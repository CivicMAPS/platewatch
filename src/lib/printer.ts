/**
 * Printing the street notice on a paired Zebra ZQ printer over Bluetooth (owner 09/12/2026). The
 * Android app's ZebraPrinter plugin lists bonded devices and writes ZPL over a serial (RFCOMM)
 * socket; the printer is chosen in Settings and kept on this device.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { deleteKv, getKv, putKv, putKvsAndQueue } from './db';
import { councilName } from './listIndex';
import { noticeZpl } from './zpl';
import { developmentStock, layout, supportedWidth, type Stationery } from './stationery';
import { sampleLabel, type Sample } from './printFixture';
import { logDiag } from './diagnostics';
import { printFailure, type PrintFailure, type PrintStage } from './printFailure';
import { toLocalIso } from './time';
import { logAudit } from './audit';
import { nextAttemptNumber, reconcileEntry, reprintBlock, summarisePrints, type PrintAttempt, type PrintOutcome, type PrintSummary } from './noticeJob';
import type { IssuedRecord } from './types';

export interface PairedPrinter {
  name: string;
  address: string;
}

interface ZebraPrinterPlugin {
  checkPermissions(): Promise<{ bluetooth: string }>;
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
const supportsZpl = (language: string) => /^(zpl|hybrid_xml_zpl|epl_zpl)$/i.test(language);

export async function inspectPrinter(p: PairedPrinter) {
  await deleteKv('printer:' + p.address);
  const started = Date.now();
  let profile: Capabilities;
  try {
    profile = await zebra.inspect({ address: p.address });
  } catch (e) {
    void logDiag('printer_inspected', { ok: false, ms: Date.now() - started, ...printFailure('printer', e) });
    throw e;
  }
  await putKv('printer:' + p.address, profile);
  // Unknown identity and a zero width are recorded as such (P0.2), not as a ready printer.
  void logDiag('printer_inspected', {
    ok: true, ms: Date.now() - started, ready: profile.ready, width: profile.width,
    languageStatus: !profile.language ? 'unknown' : supportsZpl(profile.language) ? 'compatible' : 'incompatible',
    usable: profile.ready === true && fitsWidth(profile),
    identified: !!profile.maximum && !profile.manual, ...(profile.manual ? { manualProfile: true } : {}),
    ...(!profile.width ? { widthUnknown: true } : {}), ...(!profile.model ? { modelUnknown: true } : {}),
  });
  return profile;
}

/** Attempts and pause for a live inspection before a job (P0.2): bounded, and never a transmission. */
export const PRINT_PROFILE_TRIES = 2;
export const PRINT_PROFILE_PAUSE_MS = 1500;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The profile a job is checked against (workplan 17/12/2026, P0.2). The saved inspection is used
 * when it is complete and ready; otherwise the printer is inspected again here, a bounded number
 * of times, before anything is sent. A missing, failed or zero-width inspection no longer stops
 * every later job within milliseconds of its start.
 */
async function jobProfile(p: PairedPrinter, tries: { n: number }): Promise<Capabilities | undefined> {
  const saved = await capabilities(p);
  if (saved?.ready && fitsWidth(saved)) return saved;
  let outcome: { profile: Capabilities } | { error: unknown } = { error: undefined };
  for (let i = 1; i <= PRINT_PROFILE_TRIES; i++) {
    if (i > 1) await pause(PRINT_PROFILE_PAUSE_MS);
    tries.n = i;
    try {
      const fresh = await inspectPrinter(p);
      if (fresh.ready && fitsWidth(fresh)) return fresh;
      outcome = { profile: fresh };
    } catch (e) {
      outcome = { error: e };
    }
  }
  // Still not ready: the last inspection decides (its own message), or its error.
  if ('profile' in outcome) return outcome.profile;
  throw outcome.error ?? new Error('Printer unavailable. Check range, power and paper, then try again.');
}

const fitsWidth = (p: Capabilities) => { try { usableWidth(p); return true; } catch { return false; } };

/**
 * On resume: whether the printer chosen in Settings is still paired (P0.2). Only when the Nearby
 * devices permission is already granted, so it never asks; the connection itself is made per job.
 */
export async function checkChosenPrinter(): Promise<'paired' | 'unpaired' | 'unknown' | 'none'> {
  const p = canPrint() ? await chosenPrinter() : undefined;
  if (!p) return 'none';
  try {
    if ((await zebra.checkPermissions()).bluetooth !== 'granted') return 'unknown';
    const paired = (await zebra.listPaired()).devices.some((d) => d.address === p.address);
    if (!paired) void logDiag('printer_unpaired', {});
    return paired ? 'paired' : 'unpaired';
  } catch {
    return 'unknown';
  }
}

export function usableWidth(p?: Capabilities) {
  if (!p?.language) throw new Error('The printer did not report its language. Inspect the printer in Settings.');
  if (!supportsZpl(p.language)) throw new Error('Incompatible printer language. Choose a ZPL-compatible printer without changing shared settings.');
  if (!p.width) throw new Error('The printer did not report its print width. Turn it on, close the cover and try again.');
  if (p.dpm !== 8 || ![0,384,576,832].includes(p.maximum) || !supportedWidth(p.width))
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

const historyKey = (r: Pick<IssuedRecord, 'handoffId' | 'number'>) => 'printLog:' + r.handoffId + ':' + r.number;
const history = async (key: string) => (await getKv<PrintAttempt[]>(key)) ?? [];
export const lastPrint = (p: PairedPrinter) => getKv<PrintAttempt>('lastPrint:' + p.address);

/** The attempt running in this page now: any other unfinished attempt was cut off (P0.3). */
let inFlight: string | undefined;

/** The label of the last notice the officer confirmed printed (else the last one sent), if any. */
export async function printedLabel(record: IssuedRecord): Promise<{ zpl: string; at: string; confirmed: boolean } | undefined> {
  const all = await history(historyKey(record));
  const found = new Set(all.filter((a) => a.outcome === 'reconciled' && a.printed).map((a) => a.id));
  const log = all.filter((a) => a.zpl);
  const last = log.filter((a) => a.outcome === 'confirmed' || found.has(a.id)).at(-1) ?? log.at(-1);
  return last?.zpl ? { zpl: last.zpl, at: last.at, confirmed: last.outcome === 'confirmed' || found.has(last.id) } : undefined;
}

/** The notice's print attempts, summarised (P0.3): persisted on the handset, so it survives a restart. */
export async function printStatus(record: Pick<IssuedRecord, 'handoffId' | 'number'>): Promise<PrintSummary> {
  return summarisePrints(await history(historyKey(record)), inFlight);
}

export async function copies(record: IssuedRecord) {
  const s = await printStatus(record);
  return { prints: s.copies, printedAt: s.printedAt, previous: s.state === 'none' ? undefined : s.state, status: s };
}

/**
 * The officer's finding for a print whose outcome was not known (cut off, uncertain, or never
 * answered): added to the log, never replacing it. Until this is recorded nothing more is sent.
 */
export async function reconcilePrint(record: IssuedRecord, printed: boolean): Promise<PrintSummary> {
  const key = historyKey(record);
  const log = await history(key);
  const before = summarisePrints(log, inFlight);
  if (before.state === 'printing') throw new Error('A print is in progress.');
  const entry = reconcileEntry(log, printed, toLocalIso(Date.now()));
  log.push(entry);
  await putKv(key, log);
  void logDiag('printer_reconciled', { was: before.state, printed, attempt: entry.attempt });
  void logAudit('notice_print_reconciled', { number: record.number, was: before.state, printed, attempt: entry.attempt });
  return summarisePrints(log, inFlight);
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
    // Sample jobs keep their own log per printer: never counted as, or blocking, a notice (P0.3).
    const key = record ? historyKey(record) : 'printerSamples:' + p.address;
    const id = crypto.randomUUID();
    const log = await history(key);
    let attempt: number | undefined;
    if (record) {
      const before = summarisePrints(log);
      const block = reprintBlock(before);
      if (block) {
        void logDiag('printer_job', { outcome: 'blocked', sample: false, was: before.state });
        throw Object.assign(new Error(block), { code: 'CHECK_PRINT' });
      }
      attempt = nextAttemptNumber(log);
      // Every copy after the first keeps the original number and is on the record (P0.3).
      if (attempt > 1) void logAudit('notice_reprint', { number: record.number, attempt, previous: before.state, copies: before.copies });
    }
    inFlight = record ? id : inFlight;
    let label: string | undefined;
    const started = Date.now();
    const refreshed = { n: 0 };
    // Each event carries the job's own ID and, for a notice, the handoff it belongs to (P0.2): a
    // failure can be tied to its notice without the plate, the number or the printer's address.
    const track = async (outcome: PrintOutcome, readyAfter?: boolean, failure?: PrintFailure) => {
      const event: PrintAttempt = { id, at: toLocalIso(Date.now()), outcome, readyAfter, ...(attempt ? { attempt } : {}), ...(record && label ? { zpl: label } : {}) };
      log.push(event);
      await putKvsAndQueue([[key, record ? log : log.slice(-100)], ['lastPrint:' + p.address, event]]);
      void logDiag('printer_job', {
        outcome, readyAfter, sample: !!sample, job: id, ms: Date.now() - started, ...(record ? { handoff: record.handoffId } : {}),
        ...(attempt ? { attempt } : {}), ...(refreshed.n ? { refreshed: refreshed.n } : {}), ...failure,
      });
    };
    await track('started');
    let sent = false;
    let readyAfter = false;
    let stage: PrintStage = 'profile';
    try {
      const profile = await jobProfile(p, refreshed);
      const width = usableWidth(profile);
      if (profile?.ready !== true) throw new Error('Printer not ready. Check paper, cover, temperature and pause.');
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
  } finally {
    busy = false;
    inFlight = undefined;
  }
}

export const printSample = (council: string, sample: Sample) => transmit(council, sample);
/** The method of service is no longer printed (owner 15/12/2026). */
export const printNotice = (record: IssuedRecord, council: string) => transmit(council, undefined, record);
