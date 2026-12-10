import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'au.com.civicmaps.platewatch',
  appName: 'PlateWatch',
  webDir: 'dist',
  android: {
    // Served from https://localhost inside the WebView: a secure context, so
    // camera, geolocation, crypto.subtle and IndexedDB all behave as on the web.
    allowMixedContent: false,
    appendUserAgent: 'PlateWatch',
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // Live web updates (owner 10/12/2026), self-hosted: the app itself decides what to download
    // from the PlateWatch server (src/lib/appUpdate.ts); nothing goes to Capgo's cloud.
    CapacitorUpdater: {
      autoUpdate: false,
      statsUrl: '',
      // A newer APK replaces any downloaded web bundle.
      resetWhenUpdate: true,
      // A bundle that does not report ready within 10 s rolls back to the previous one.
      appReadyTimeout: 10000,
    },
  },
};

export default config;
