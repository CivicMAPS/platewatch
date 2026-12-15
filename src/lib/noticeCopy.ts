/**
 * A readable copy of the printed notice (owner 15/12/2026: the officer reviews "a copy of the printed
 * infringement" in the package). Read back from the ZPL that went to the printer, so it is the text
 * the driver received, line for line: each text field in print order, a printed rule as a divider,
 * and the barcode left out (its number is printed beside it). Fields printed at the same height
 * (a label and its value, e.g. "Rego:" and "TX0449") read as one line. Pure.
 */
export type CopyLine = { kind: 'text'; text: string } | { kind: 'rule' };

/** ^FH fields escape characters as _XX (hex). */
const unescape = (s: string) => s.replace(/_([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

export function zplCopy(zpl: string): CopyLine[] {
  const out: CopyLine[] = [];
  let lastY: number | null = null;
  // One field: from ^FO (origin) to ^FS (separator).
  for (const field of zpl.split('^FS')) {
    const start = field.lastIndexOf('^FO');
    if (start < 0) continue;
    const f = field.slice(start);
    const y = Number(/^\^FO\d+,(\d+)/.exec(f)?.[1] ?? NaN);
    const box = /\^GB(\d+),(\d+)/.exec(f);
    if (box) {
      // A full-width rule, not a small drawn mark (e.g. the test print's dash).
      if (Number(box[1]) >= 200 && Number(box[2]) <= 6) { out.push({ kind: 'rule' }); lastY = null; }
      continue;
    }
    if (/\^B[A-Z0-9]/.test(f.replace(/\^BY[^^]*/, ''))) continue; // a barcode field
    const fd = f.indexOf('^FD');
    if (fd < 0) continue;
    const raw = f.slice(fd + 3);
    const text = f.includes('^FH') ? unescape(raw) : raw;
    const prev = out[out.length - 1];
    if (prev?.kind === 'text' && y === lastY) prev.text += ` ${text}`;
    else out.push({ kind: 'text', text });
    lastY = y;
  }
  return out;
}
