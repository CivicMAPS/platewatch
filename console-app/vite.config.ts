import { cpSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import pkg from '../package.json' with { type: 'json' };

/** The text reader for reported signs, the same files as the handset's (`npm run ocr:assets`), served at /console/ocr/. */
const ocrDir = fileURLToPath(new URL('../public/ocr', import.meta.url));
const ocrVersion = `${ocrDir}/VERSION.json`;
const ocrDigest: string = existsSync(ocrVersion) ? JSON.parse(readFileSync(ocrVersion, 'utf8')).digest ?? '' : '';

/**
 * The staff console (React), served by the PlateWatch server at /console/ (console switchover,
 * 21/12/2026; docs/plans/console-2027/SWITCHOVER.md). Vite compiles the JSX itself (automatic runtime), so
 * no React plugin is needed for the build. Output: dist-console/, copied into the server image.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/console/',
  // The Google Maps key and Map ID (VITE_GOOGLE_MAPS_*) are the handset's: the repository's .env, or the image build's arguments.
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [tailwindcss(), {
    name: 'console-ocr', apply: 'build',
    writeBundle({ dir }) { cpSync(ocrDir, `${dir}/ocr`, { recursive: true }); },
  }],
  // The server puts a nonce made for each page here (server/app.ts, consoleNextCsp); Google Maps reuses it.
  html: { cspNonce: '__PW_CSP_NONCE__' },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __OCR_DIGEST__: JSON.stringify(ocrDigest) },
  build: {
    outDir: fileURLToPath(new URL('../dist-console', import.meta.url)),
    emptyOutDir: true,
    // Under CONSOLE_CSP (script-src 'self') nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    // React Router and TanStack Query mark modules "use client" (React Server Components); meaningless here.
    rolldownOptions: { onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log); } },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8787', '/console/ocr': 'http://127.0.0.1:8787' } },
});
