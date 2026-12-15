/** Measurements in dots at 8 dots/mm, except physical roll width. Sensor and tear
 * settings are operator calibration targets, never commands to change shared hardware. */
export interface Stationery {
  council: string;
  id: string;
  revision: number;
  mediaMm: number;
  content: number;
  orientation: 'N' | 'I';
  header: number;
  footer: number;
  x: number;
  y: number;
  length: number; // 0 = continuous
  sensor: 'continuous' | 'mark' | 'gap/notch';
  tear: number;
  quiet: number;
  branding: boolean;
  statutory: boolean;
  fields: 'all';
  overflow: 'reject';
}

export function developmentStock(council: string): Stationery {
  return { council, id: 'uncalibrated', revision: 1, mediaMm: 58, content: 352, orientation: 'N',
    header: 0, footer: 0, x: 0, y: 0, length: 0, sensor: 'continuous', tear: 0,
    quiet: 20, branding: false, statutory: false, fields: 'all', overflow: 'reject' };
}

export function layout(s: Stationery, width: number) {
  const { mediaMm, content, header, footer, x, y, length, quiet, tear } = s;
  const margin = width <= 576 ? 16 : 24;
  const left = margin + x;
  const module = width <= 576 ? 2 : 3;
  const clearance = Math.max(quiet, module * 10);
  if (![mediaMm, content, header, footer, x, y, length, quiet, tear, s.revision].every(Number.isSafeInteger)
      || mediaMm < 1 || mediaMm > 120 || width > mediaMm * 8 || left < 0 || left + content > width
      || header < 0 || footer < 0 || length < 0 || length > 32000 || quiet < 20
      || Math.max(24, header) + y < header || Math.abs(tear) > 120
      || !['N','I'].includes(s.orientation) || !['mark','gap/notch','continuous'].includes(s.sensor)
      || (!length && s.sensor !== 'continuous') || s.fields !== 'all' || s.overflow !== 'reject')
    throw new Error('Check stationery dimensions, sensor, offsets and clearances.');
  // Code C start + ten digit pairs + checksum at 11 modules each, then 13 for stop.
  const bars = 145 * module;
  if (content < bars + 2 * clearance) throw new Error('Barcode and both quiet zones must fit on the stationery.');
  return { left, top: Math.max(24, header) + y, module, barcodeX: left + Math.floor((content - bars) / 2) };
}
