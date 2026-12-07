/**
 * Read a large JSON object a piece at a time (large backup restore): top-level values are parsed
 * one by one, and the arrays named in `stream` hand over one element at a time, so the file never
 * exists as one string and its large arrays (scans with their images) never as one value.
 */

/** Collects the raw text of one JSON value across chunks. */
class ValueText {
  private parts: string[] = [];
  private kind: 'none' | 'nest' | 'str' | 'scalar' = 'none';
  private depth = 0;
  private inStr = false;
  private esc = false;

  /** Consume from `s` at `i`; the index just after the value when it is complete, else -1. */
  feed(s: string, i: number): number {
    const start = i;
    if (this.kind === 'none') {
      const c = s[i];
      this.kind = c === '{' || c === '[' ? 'nest' : c === '"' ? 'str' : 'scalar';
      if (this.kind === 'str') { this.inStr = true; i++; }
    }
    while (i < s.length) {
      if (this.inStr) {
        if (this.esc) { this.esc = false; i++; continue; }
        // Strings (image data URLs) are long: jump to the next quote or backslash.
        const q = s.indexOf('"', i);
        const b = s.indexOf('\\', i);
        if (b >= 0 && (q < 0 || b < q)) {
          if (b + 1 >= s.length) { this.esc = true; i = s.length; } else i = b + 2;
          continue;
        }
        if (q < 0) { i = s.length; break; }
        i = q + 1;
        this.inStr = false;
        if (this.kind === 'str') return this.done(s, start, i);
        continue;
      }
      const c = s[i]!;
      if (this.kind === 'scalar') {
        if (c === ',' || c === '}' || c === ']' || c === ' ' || c === '\n' || c === '\r' || c === '\t') return this.done(s, start, i);
      } else if (c === '"') this.inStr = true;
      else if (c === '{' || c === '[') this.depth++;
      else if (c === '}' || c === ']') {
        this.depth--;
        if (this.depth === 0) return this.done(s, start, i + 1);
      }
      i++;
    }
    this.parts.push(s.slice(start));
    return -1;
  }

  /** A number, true, false or null ends with the input. */
  get scalarPending(): boolean { return this.kind === 'scalar'; }

  private done(s: string, start: number, end: number): number {
    this.parts.push(s.slice(start, end));
    return end;
  }

  value(): unknown {
    const v: unknown = JSON.parse(this.parts.join(''));
    this.parts = [];
    return v;
  }
}

const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\r' || c === '\t';

export class JsonSyntaxError extends Error {}

/**
 * Stream a JSON object: `onValue(key, value)` for each top-level value, except the arrays named
 * in `stream`, whose elements go to `onElement(key, element)` one at a time (an empty or null
 * value there gives none). Throws JsonSyntaxError on anything but one well-formed object.
 */
export async function streamJsonObject(
  chunks: AsyncIterable<string> | Iterable<string>,
  stream: ReadonlySet<string>,
  onValue: (key: string, value: unknown) => void,
  onElement: (key: string, element: unknown) => void,
): Promise<void> {
  type State = 'open' | 'key' | 'keyText' | 'colon' | 'value' | 'valueText' | 'arr' | 'elem' | 'arrSep' | 'sep' | 'done';
  let state: State = 'open';
  let key = '';
  let text = new ValueText();
  let first = true;
  const fail = (): never => { throw new JsonSyntaxError('File is not valid JSON.'); };
  const parse = () => { try { return text.value(); } catch { return fail(); } };
  for await (const s of chunks) {
    let i = 0;
    while (i < s.length) {
      const c = s[i]!;
      switch (state) {
        case 'keyText': case 'valueText': case 'elem': {
          const end = text.feed(s, i);
          if (end < 0) { i = s.length; break; }
          i = end;
          if (state === 'keyText') { const k = parse(); if (typeof k !== 'string') fail(); key = k as string; state = 'colon'; }
          else if (state === 'valueText') { onValue(key, parse()); state = 'sep'; }
          else { onElement(key, parse()); state = 'arrSep'; }
          text = new ValueText();
          break;
        }
        default:
          i++;
          if (isSpace(c)) break;
          if (state === 'open') { if (c !== '{') fail(); state = 'key'; first = true; }
          else if (state === 'key') {
            if (c === '}' && first) state = 'done';
            else if (c === '"') { state = 'keyText'; i--; }
            else fail();
          } else if (state === 'colon') { if (c !== ':') fail(); state = 'value'; }
          else if (state === 'value') {
            if (stream.has(key) && c === '[') { state = 'arr'; first = true; }
            else { state = 'valueText'; i--; }
          } else if (state === 'arr') {
            if (c === ']' && first) state = 'sep';
            else { state = 'elem'; i--; }
          } else if (state === 'arrSep') {
            if (c === ',') { state = 'arr'; first = false; }
            else if (c === ']') state = 'sep';
            else fail();
          } else if (state === 'sep') {
            if (c === ',') { state = 'key'; first = false; }
            else if (c === '}') state = 'done';
            else fail();
          } else fail(); // done: only white space may follow
      }
    }
  }
  if (state === 'valueText' && text.scalarPending) fail(); // an object cannot end inside a value
  if (state !== 'done') fail();
}

/** A Blob's text, decoded chunk by chunk. */
export async function* blobText(blob: Blob): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const s = decoder.decode(value, { stream: true });
    if (s) yield s;
  }
  const rest = decoder.decode();
  if (rest) yield rest;
}
