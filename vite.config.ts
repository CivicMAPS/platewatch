/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };
import { appBuild } from './scripts/build-info.mjs';
import { NAVIGATE_FALLBACK_DENYLIST } from './scripts/sw-navigation.mjs';

/**
 * Content Security Policy applied to the production build.
 *
 * - Inline scripts are blocked. Google Maps builds allow the SDK's injected
 *   stylesheets via style-src-elem and keep inline style attributes blocked.
 * - 'wasm-unsafe-eval' is the narrowest grant that permits the Tesseract OCR
 *   WebAssembly core to compile. It does NOT permit eval()/new Function().
 * - blob:/mediastream: cover captured evidence images and the live camera.
 *
 * The same policy (plus header-only directives) is emitted to dist/_headers
 * for hosts such as Cloudflare Pages / Netlify. See docs/SECURITY.md.
 */
export const CSP_DIRECTIVES: Record<string, string> = {
  'default-src': "'self'",
  'script-src': "'self' 'wasm-unsafe-eval'",
  'worker-src': "'self' blob:",
  // The PlateWatch backend (docs/BACKEND.md) is configured at run time, so any HTTPS origin is
  // allowed, plus plain HTTP to this machine and the Android emulator's host alias for local
  // testing. Add origins with VITE_PLATEWATCH_CONNECT_SRC (space-separated) at build time.
  'connect-src': ["'self' blob: data: https: http://localhost:* http://127.0.0.1:* http://10.0.2.2:*", process.env.VITE_PLATEWATCH_CONNECT_SRC ?? ''].join(' ').trim(),
  'img-src': "'self' blob: data:",
  'media-src': "'self' blob: mediastream:",
  'style-src': "'self'",
  'font-src': "'self'",
  'manifest-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'self'",
  'form-action': "'self'",
};

const HEADER_ONLY_DIRECTIVES: Record<string, string> = {
  'frame-ancestors': "'none'",
};

const toPolicy = (d: Record<string, string>) =>
  Object.entries(d)
    .map(([k, v]) => `${k} ${v}`)
    .join('; ');

function cspPlugin(): Plugin {
  let build = false;
  let googleMaps = false;
  let policy: Record<string, string>;
  return {
    name: 'platewatch-csp',
    config(_config, { command, mode }) {
      build = command === 'build';
      const env = loadEnv(mode, process.cwd());
      const configured = env.VITE_PLATEWATCH_MAP_TILE_ORIGIN?.trim();
      const tiles = new URL(configured || 'https://tile.openstreetmap.org');
      if (tiles.protocol !== 'https:' || tiles.username || tiles.password || tiles.href !== `${tiles.origin}/`) {
        throw new Error('VITE_PLATEWATCH_MAP_TILE_ORIGIN must be an HTTPS origin without a path or credentials');
      }
      policy = { ...CSP_DIRECTIVES, 'img-src': `${CSP_DIRECTIVES['img-src']} ${tiles.origin}` };
      googleMaps = !!env.VITE_GOOGLE_MAPS_API_KEY?.trim();
      if (googleMaps) {
        policy['script-src'] += ' https://maps.googleapis.com https://maps.gstatic.com';
        policy['img-src'] += ' https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com https://*.ggpht.com';
        policy['style-src-elem'] = "'self' 'unsafe-inline' https://fonts.googleapis.com";
        policy['font-src'] += ' https://fonts.gstatic.com';
        policy['frame-src'] = 'https://www.google.com';
      }
      return { define: { 'import.meta.env.VITE_PLATEWATCH_MAP_TILE_ORIGIN': JSON.stringify(tiles.origin) } };
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (googleMaps) html = html.replace('name="referrer" content="no-referrer"', 'name="referrer" content="strict-origin-when-cross-origin"');
        // Vite dev server injects <style> tags for HMR, so the meta CSP is only
        // applied to production output.
        if (!build) return html;
        return html.replace(
          '<!--CSP-->',
          `<meta http-equiv="Content-Security-Policy" content="${toPolicy(policy)}" />`,
        );
      },
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: [
          '/*',
          `  Content-Security-Policy: ${toPolicy({ ...policy, ...HEADER_ONLY_DIRECTIVES })}`,
          '  X-Content-Type-Options: nosniff',
          `  Referrer-Policy: ${googleMaps ? 'strict-origin-when-cross-origin' : 'no-referrer'}`,
          '  Permissions-Policy: camera=(self), geolocation=(self), microphone=(), payment=(), usb=()',
          '  Cross-Origin-Opener-Policy: same-origin',
          '',
          '/ocr/*',
          '  Cache-Control: public, max-age=31536000, immutable',
          '',
        ].join('\n'),
      });
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __OCR_DIGEST__: JSON.stringify(existsSync('public/ocr/VERSION.json') ? JSON.parse(readFileSync('public/ocr/VERSION.json', 'utf8')).digest ?? '' : ''),
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Which build is on the phone (6 Dec 2026: a stale APK could not be told from a new one;
    // 8 Dec 2026: the branch too, as the commit alone did not say where it came from).
    __APP_BUILD__: JSON.stringify(
      appBuild(process.env, (args) => execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()),
    ),
  },
  plugins: [
    tailwindcss(),
    cspPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        id: './',
        name: 'PlateWatch',
        short_name: 'PlateWatch',
        description: 'Number plate scanning for timed parking, allow lists and hot lists.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F7F8FA',
        theme_color: '#0F1A32',
        categories: ['productivity', 'utilities'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2,ttf}', 'melbourne/*.json', 'geo/*.json'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        globIgnores: ['ocr/**'],
        navigateFallback: 'index.html',
        // When the backend serves this app, its API, the console and the public pages share the origin.
        navigateFallbackDenylist: NAVIGATE_FALLBACK_DENYLIST,
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // OCR runtime is large (≈7 MB for the one core variant a device
            // actually uses + 3 MB model). Cache on first use rather than
            // precaching all three CPU variants.
            urlPattern: ({ url }) => url.pathname.includes('/ocr/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'platewatch-ocr',
              expiration: { maxEntries: 16 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    env: { TZ: 'Australia/Melbourne' },
  },
});
