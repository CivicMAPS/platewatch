/**
 * Printing the street notice on a paired Zebra ZQ printer over Bluetooth (owner 09/12/2026). The
 * Android app's ZebraPrinter plugin lists bonded devices and writes ZPL over a serial (RFCOMM)
 * socket; the printer is chosen in Settings and kept on this device.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { deleteKv, getKv, putKv } from './db';
import { councilName } from './listIndex';
import { noticeZpl, type NoticeOptions } from './zpl';
import type { IssuedRecord, ServiceMethod } from './types';

export interface PairedPrinter {
  name: string;
  address: string;
}

interface ZebraPrinterPlugin {
  listPaired(): Promise<{ devices: PairedPrinter[] }>;
  print(opts: { address: string; data: string }): Promise<void>;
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

/** Conservative fallback for serial-number-only Bluetooth names. Never assume four-inch media. */
export function printerWidthDots(name: string): number {
  const model = name.toUpperCase().replace(/[\s_-]/g, '');
  if (/ZQ(?:630|520|521)(?!\d)/.test(model)) return 832;
  if (/ZQ(?:320|620|510|511)(?!\d)/.test(model)) return 576;
  return 384;
}

/** The council's penalty / payment / review / court wording for the notice, once supplied. */
export const noticeTerms = (): Promise<string | undefined> => getKv<string>(TERMS_KEY);

export async function printNotice(record: IssuedRecord, council: string, method?: ServiceMethod, extra: Partial<NoticeOptions> = {}): Promise<void> {
  if (!canPrint()) throw new Error('Printing needs the PlateWatch Android app and a paired Zebra printer.');
  const p = await chosenPrinter();
  if (!p) throw new Error('Choose the Zebra printer in Settings first.');
  const data = noticeZpl(record, { councilName: councilName(council), terms: await noticeTerms(), method, ...extra, widthDots: Math.min(extra.widthDots ?? printerWidthDots(p.name), printerWidthDots(p.name)) });
  await zebra.print({ address: p.address, data });
}
