#!/usr/bin/env node
/**
 * Copies the Tesseract OCR runtime (worker, LSTM-only WASM cores, English
 * traineddata) from node_modules into public/ocr so the app runs fully
 * offline, never touches a CDN, and stays compatible with a strict CSP.
 *
 * Output layout (served from /ocr/<digest>/):
 *   ocr/worker.min.js
 *   ocr/core/tesseract-core-{lstm,simd-lstm,relaxedsimd-lstm}.wasm.js
 *   ocr/lang/eng.traineddata
 *
 * The model is stored decompressed on purpose: Android's asset packager (aapt)
 * silently strips ".gz" assets to their decompressed name, which would break a
 * gzip langPath inside the APK. One uncompressed file works for web and APK.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'ocr');

const tesseractDir = dirname(require.resolve('tesseract.js/package.json'));
const coreDir = dirname(require.resolve('tesseract.js-core/package.json'));
const langDir = dirname(require.resolve('@tesseract.js-data/eng/package.json'));

const files = [
  [join(tesseractDir, 'dist', 'worker.min.js'), join(out, 'worker.min.js')],
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'].map(
    (f) => [join(coreDir, f), join(out, 'core', f)],
  ),
];

// best_int = integerised "best" LSTM model: high accuracy, compact.
const modelSrc = join(langDir, '4.0.0_best_int', 'eng.traineddata.gz');
const modelDest = join(out, 'lang', 'eng.traineddata');

const assets = await Promise.all(files.map(async ([src, dest]) => [dest.slice(out.length + 1), await readFile(src)]));
assets.push([modelDest.slice(out.length + 1), gunzipSync(await readFile(modelSrc))]);
const hash = createHash('sha256');
for (const [name, bytes] of assets) hash.update(name).update(createHash('sha256').update(bytes).digest());
const digest = hash.digest('hex');
await rm(out, { recursive: true, force: true });
for (const [name, bytes] of assets) {
  const dest = join(out, digest, name);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}

const tesseractVersion = require('tesseract.js/package.json').version;
const coreVersion = require('tesseract.js-core/package.json').version;
await writeFile(
  join(out, 'VERSION.json'),
  JSON.stringify({ digest, tesseract: tesseractVersion, core: coreVersion, lang: 'eng 4.0.0_best_int' }, null, 2) + '\n',
);

console.log(`[ocr:assets] ${assets.length} file(s) copied → public/ocr (tesseract.js ${tesseractVersion}, core ${coreVersion})`);
