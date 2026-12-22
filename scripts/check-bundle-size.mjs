#!/usr/bin/env node
/**
 * Review R4 (22/12/2026): size budgets for the built handset app (dist/) and console (dist-console/),
 * so they cannot grow unnoticed. Measured 22/12/2026: handset entry 980.6 kB, console entry 538.0 kB,
 * handset precache 5,802 KiB over 29 entries. The budgets leave about 10% room; raise one only on
 * purpose, with the reason in the commit. Run after `npm run build` and `npm run console:build`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BUDGETS = { handsetEntryKB: 1080, consoleEntryKB: 600, handsetPrecacheKiB: 6400, handsetPrecacheEntries: 35 };

const kB = (n) => n / 1000;
/** The largest JS file in a build's assets: the entry chunk. */
function entry(dir) {
  const assets = join(root, dir, 'assets');
  const js = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => ({ f, size: statSync(join(assets, f)).size }));
  if (!js.length) throw new Error(`${dir}: no JS in assets (build it first)`);
  const big = js.sort((a, b) => b.size - a.size)[0];
  return { ...big, gzip: gzipSync(readFileSync(join(assets, big.f))).length };
}

export function check() {
  const out = [];
  const fail = [];
  const h = entry('dist');
  const c = entry('dist-console');
  const sw = readFileSync(join(root, 'dist', 'sw.js'), 'utf8');
  const urls = [...new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1]))];
  const precache = urls.reduce((n, u) => n + statSync(join(root, 'dist', u)).size, 0);
  const rows = [
    ['handset entry', `${kB(h.size).toFixed(1)} kB (gzip ${kB(h.gzip).toFixed(1)} kB)`, kB(h.size) <= BUDGETS.handsetEntryKB, `${BUDGETS.handsetEntryKB} kB`],
    ['console entry', `${kB(c.size).toFixed(1)} kB (gzip ${kB(c.gzip).toFixed(1)} kB)`, kB(c.size) <= BUDGETS.consoleEntryKB, `${BUDGETS.consoleEntryKB} kB`],
    ['handset precache', `${(precache / 1024).toFixed(0)} KiB in ${urls.length} entries`, precache / 1024 <= BUDGETS.handsetPrecacheKiB && urls.length <= BUDGETS.handsetPrecacheEntries, `${BUDGETS.handsetPrecacheKiB} KiB, ${BUDGETS.handsetPrecacheEntries} entries`],
  ];
  for (const [what, got, ok, budget] of rows) (ok ? out : fail).push(`${ok ? '✓' : '✗'} ${what}: ${got} (budget ${budget})`);
  return { out, fail };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { out, fail } = check();
  for (const l of [...out, ...fail]) console.log(l);
  if (fail.length) { console.error('Over the size budget: see scripts/check-bundle-size.mjs.'); process.exit(1); }
}
