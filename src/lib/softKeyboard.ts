import { Capacitor, registerPlugin } from '@capacitor/core';

interface SoftKeyboardPlugin { show(): Promise<void> }
const plugin = registerPlugin<SoftKeyboardPlugin>('SoftKeyboard');

/**
 * Raise the on-screen keyboard for the focused field (Android app). A browser, and the WebView without
 * a tap, ignore a focus made by a timer; the next manual entry opens by itself (field test 18/12/2026).
 */
export async function showSoftKeyboard(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android' || !Capacitor.isPluginAvailable('SoftKeyboard')) return;
  try { await plugin.show(); } catch { /* an older APK without the plugin: the officer taps the box */ }
}
