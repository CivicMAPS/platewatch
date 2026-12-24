/** Reads lit templates without a DOM. */
/** The markup of a template with its values, and the click handler of the element with `testid`. */
export function read(t: unknown): string {
  if (Array.isArray(t)) return t.map(read).join('');
  if (t && typeof t === 'object' && 'strings' in t) {
    const { strings, values } = t as { strings: readonly string[]; values: unknown[] };
    return strings.map((s, i) => s + (i < values.length ? read(values[i]) : '')).join('');
  }
  return typeof t === 'string' || typeof t === 'number' ? String(t) : '';
}
export function clicker(t: unknown, testid: string): (() => void) | undefined {
  if (Array.isArray(t)) return t.map((x) => clicker(x, testid)).find(Boolean);
  if (!t || typeof t !== 'object' || !('strings' in t)) return undefined;
  const { strings, values } = t as { strings: readonly string[]; values: unknown[] };
  const at = strings.findIndex((s) => s.includes(`data-testid="${testid}"`));
  if (at >= 0) for (let i = at; i < values.length; i++) if (typeof values[i] === 'function') return values[i] as () => void;
  return clicker(values, testid);
}
