import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import pkg from '../package.json' with { type: 'json' };

/**
 * The staff console (React), served by the PlateWatch server at /console/next/ during the port
 * (docs/plans/console-2027/ws1/WORKPLAN.md). Vite compiles the JSX itself (automatic runtime), so
 * no React plugin is needed for the build. Output: dist-console/, copied into the server image.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/console/next/',
  // The Google Maps key and Map ID (VITE_GOOGLE_MAPS_*) are the handset's: the repository's .env, or the image build's arguments.
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [tailwindcss()],
  // The server puts a nonce made for each page here (server/app.ts, consoleNextCsp); Google Maps reuses it.
  html: { cspNonce: '__PW_CSP_NONCE__' },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: {
    outDir: fileURLToPath(new URL('../dist-console', import.meta.url)),
    emptyOutDir: true,
    // Under CONSOLE_CSP (script-src 'self') nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    // React Router and TanStack Query mark modules "use client" (React Server Components); meaningless here.
    rolldownOptions: { onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log); } },
  },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
});
