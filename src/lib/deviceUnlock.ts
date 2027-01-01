/**
 * D51: the phone's own unlock (fingerprint, face or screen lock) for PlateWatch after less than 15
 * minutes idle (android/.../DeviceUnlock.java). In a browser, or an APK without the plugin, it is
 * not available and the officer number and PIN are asked instead.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

interface DeviceUnlockPlugin {
  status(): Promise<{ secure: boolean }>;
  confirm(opts: { title: string; subtitle?: string }): Promise<{ ok: boolean; reason?: string }>;
}

const plugin = registerPlugin<DeviceUnlockPlugin>('DeviceUnlock');

export async function deviceUnlockAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('DeviceUnlock')) return false;
  try {
    return (await plugin.status()).secure;
  } catch {
    return false;
  }
}

export async function confirmDeviceUnlock(subtitle: string, title = 'Unlock PlateWatch'): Promise<boolean> {
  try {
    return (await plugin.confirm({ title, subtitle })).ok;
  } catch {
    return false;
  }
}
