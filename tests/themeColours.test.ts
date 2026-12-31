import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * styles.css drops Tailwind's stock colours (`--color-*: initial`), so a class such as `bg-red-700`
 * draws nothing: a white-on-white button that a test ID still finds and clicks (record page,
 * 29/12/2026). Every shaded colour class in the app must be a colour the theme has.
 */
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));

describe('colour classes', () => {
  it('only name colours the theme has', () => {
    const theme = new Set([...readFileSync('src/styles.css', 'utf8').matchAll(/--color-([a-z]+-\d{2,3}):/g)].map((m) => m[1]!));
    expect(theme.has('neutral-600')).toBe(true);
    const used = /\b(?:bg|text|border(?:-[trblxy])?|from|via|to|ring|fill|stroke|divide|outline|accent|decoration|shadow|caret|placeholder)-([a-z]+-(?:50|[1-9]00|950))\b/g;
    const missing = [...files('src'), 'index.html'].flatMap((f) => [...readFileSync(f, 'utf8').matchAll(used)].filter((m) => !theme.has(m[1]!)).map((m) => `${f}: ${m[0]}`));
    expect(missing).toEqual([]);
  });
});
