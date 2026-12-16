/**
 * Printing the street notice on a paired Zebra ZQ printer over Bluetooth (owner 09/12/2026). The
 * Android app's ZebraPrinter plugin lists bonded devices and writes ZPL over a serial (RFCOMM)
 * socket; the printer is chosen in Settings and kept on this device.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { deleteKv, getKv, putKv, putKvsAndQueue } from './db';
import { councilName } from './listIndex';
import { noticeZpl } from './zpl';
import { developmentStock, layout, type Stationery } from './stationery';
import { sampleLabel, type Sample } from './printFixture';
import { logDiag } from './diagnostics';
import { printFailure, type PrintStage } from './printFailure';
import { toLocalIso } from './time';
import type { IssuedRecord } from './types';

export interface PairedPrinter {
  name: string;
  address: string;
}

interface ZebraPrinterPlugin {
  listPaired(): Promise<{ devices: PairedPrinter[] }>;
  inspect(opts: {address: string}): Promise<Capabilities>;
  print(opts: {address: string; data: string; width: number; media: string}): Promise<{readyAfter: boolean}>;
}

const zebra = registerPlugin<ZebraPrinterPlugin>('ZebraPrinter');
const PRINTER_KEY = 'zebraPrinter';
const TERMS_KEY = 'noticeTerms';

/** Printing needs the Android app (a browser cannot open a Bluetooth serial socket). */
export const canPrint = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

export async function pairedPrinters(): Promise<PairedPrinter[]> {
  if (!canPrint()) return [];
  return (await zebra.listPaired()).devices;
}

export const chosenPrinter = (): Promise<PairedPrinter | undefined> => getKv<PairedPrinter>(PRINTER_KEY);
export const choosePrinter = (p: PairedPrinter | null): Promise<void> => (p ? putKv(PRINTER_KEY, { name: p.name, address: p.address }) : deleteKv(PRINTER_KEY));

export interface Capabilities {
  language: string;
  model?: string;
  firmware?: string;
  maximum: number;
  manual: string;
  width: number;
  dpm: number;
  media?: string;
  battery?: string;
  ready: boolean;
}

export const capabilities = (p: PairedPrinter) => getKv<Capabilities>('printer:' + p.address);
export async function inspectPrinter(p: PairedPrinter) {
  await deleteKv('printer:' + p.address);
  const profile = await zebra.inspect({ address: p.address });
  await putKv('printer:' + p.address, profile);
  void logDiag('printer_inspected', { ready: profile.ready, width: profile.width, identified: !!profile.maximum && !profile.manual });
  return profile;
}

export function usableWidth(p?: Capabilities) {
  if (!p || !/^(zpl|hybrid_xml_zpl|epl_zpl)$/i.test(p.language))
    throw new Error('Inspect the printer in Settings. Only an authorised administrator should enable ZPL using Zebra Printer Setup Utility.');
  if (p.dpm !== 8 || ![0,384,576,832].includes(p.maximum) || !Number.isInteger(p.width) || p.width < 384)
    throw new Error('Check the printer resolution and configured print width.');
  return Math.min(p.maximum || 384, p.width);
}

export const stockFor = async (council: string) => (await getKv<Stationery>('stock:' + council)) ?? developmentStock(council);
export const saveStock = (stock: Stationery) => putKv('stock:' + stock.council, stock);
/**
 * The council's own notice wording (owner 15/12/2026: a council setting): the lead-in before the
 * offence and the payment, review and court wording. Unset parts print the defaults in zpl.ts. The
 * terms saved before 15/12/2026 under one key for every council are still read.
 */
export interface NoticeWording { leadIn?: string; terms?: string }
const wordingKey = (council: string) => 'noticeWording:' + council;
export async function noticeWording(council: string): Promise<NoticeWording> {
  const saved = await getKv<NoticeWording>(wordingKey(council));
  const terms = saved?.terms ?? (await getKv<string>(TERMS_KEY));
  return { ...(saved?.leadIn?.trim() ? { leadIn: saved.leadIn.trim() } : {}), ...(terms?.trim() ? { terms: terms.trim() } : {}) };
}
export const saveNoticeWording = (council: string, w: NoticeWording) =>
  putKv(wordingKey(council), { leadIn: w.leadIn?.trim() ?? '', terms: w.terms?.trim() ?? '' });

type Outcome = 'started' | 'failed' | 'uncertain' | 'transmitted' | 'confirmed' | 'unconfirmed';
interface Attempt { id: string; at: string; outcome: Outcome; readyAfter?: boolean; /** The label sent, for a notice (the package's printed copy). */ zpl?: string }
const historyKey = (r: IssuedRecord) => 'printLog:' + r.handoffId + ':' + r.number;
const history = async (key: string) => (await getKv<Attempt[]>(key)) ?? [];
export const lastPrint = (p: PairedPrinter) => getKv<Attempt>('lastPrint:' + p.address);

/** The label of the last notice the officer confirmed printed (else the last one sent), if any. */
export async function printedLabel(record: IssuedRecord): Promise<{ zpl: string; at: string; confirmed: boolean } | undefined> {
  const log = (await history(historyKey(record))).filter((a) => a.zpl);
  const last = log.filter((a) => a.outcome === 'confirmed').at(-1) ?? log.at(-1);
  return last?.zpl ? { zpl: last.zpl, at: last.at, confirmed: last.outcome === 'confirmed' } : undefined;
}

export async function copies(record: IssuedRecord) {
  const log = await history(historyKey(record));
  const confirmed = log.filter(a => a.outcome === 'confirmed');
  return { prints: confirmed.length, printedAt: confirmed.at(-1)?.at, previous: log.at(-1)?.outcome };
}

let busy = false;
async function transmit(council: string, sample: Sample | undefined, record?: IssuedRecord) {
  if (busy) throw new Error('A print is in progress.');
  busy = true;
  try {
    const p = await chosenPrinter();
    if (!p || !canPrint()) {
      const e = new Error('Choose a paired Zebra printer in Android Settings.');
      void logDiag('printer_job', { outcome: 'failed', sample: !!sample, ...printFailure('printer', e) });
      throw e;
    }
    const key = record ? historyKey(record) : 'printerSamples:' + p.address;
    const id = crypto.randomUUID();
    const log = await history(key);
    let label: string | undefined;
    const track = async (outcome: Outcome, readyAfter?: boolean, failure?: ReturnType<typeof printFailure>) => {
      const event = { id, at: toLocalIso(Date.now()), outcome, readyAfter, ...(record && label ? { zpl: label } : {}) };
      log.push(event);
      await putKvsAndQueue([[key, record ? log : log.slice(-100)], ['lastPrint:' + p.address, event]]);
      void logDiag('printer_job', { outcome, readyAfter, sample: !!sample, ...failure });
    };
    await track('started');
    let sent = false;
    let readyAfter = false;
    let stage: PrintStage = 'profile';
    try {
      const profile = await capabilities(p);
      const width = usableWidth(profile);
      stage = 'stock';
      const stock = await stockFor(council);
      if (stock.council !== council || stock.sensor !== profile?.media)
        throw new Error('Check the council and sensor against the inspected media.');
      stage = 'layout';
      layout(stock, width);
      stage = 'label';
      const data = sample ? sampleLabel(sample, stock, width) : noticeZpl(record!, {
        stock, councilName: councilName(council), widthDots: width, ...(await noticeWording(council)), test: 'workflow',
      });
      label = data;
      stage = 'send';
      sent = true;
      const result = await zebra.print({ address: p.address, data, width, media: stock.sensor });
      readyAfter = result.readyAfter;
      await track('transmitted', readyAfter);
    } catch (e) {
      const uncertain = sent && (e as {code?: string}).code !== 'NOT_SENT';
      await track(uncertain ? 'uncertain' : 'failed', undefined, printFailure(stage, e));
      if (uncertain) throw new Error('Outcome uncertain. Inspect paper and queue before retrying.');
      throw e;
    }
    const confirmed = window.confirm((readyAfter ? 'Transmitted.' : 'Transmitted but printer busy or not ready. Check for errors.') + ' Is there a complete, legible physical copy with the correct number? Cancel if missing or uncertain.');
    await track(confirmed ? 'confirmed' : 'unconfirmed', readyAfter);
    return confirmed;
  } finally { busy = false; }
}

export const printSample = (council: string, sample: Sample) => transmit(council, sample);
/** The method of service is no longer printed (owner 15/12/2026). */
export const printNotice = (record: IssuedRecord, council: string) => transmit(council, undefined, record);
