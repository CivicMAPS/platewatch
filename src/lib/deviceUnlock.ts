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

/** Whether the phone has a screen lock. Undefined where PlateWatch cannot tell. */
async function screenLock(): Promise<boolean | undefined> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('DeviceUnlock')) return undefined;
  try {
    return (await plugin.status()).secure;
  } catch {
    return undefined;
  }
}

export const deviceUnlockAvailable = async (): Promise<boolean> => (await screenLock()) === true;

/** Android says that the phone has no screen lock: not the same as being unable to ask, as in a browser. */
export const deviceHasNoLock = async (): Promise<boolean> => (await screenLock()) === false;

export async function confirmDeviceUnlock(subtitle: string, title = 'Unlock PlateWatch'): Promise<boolean> {
  try {
    return (await plugin.confirm({ title, subtitle })).ok;
  } catch {
    return false;
  }
}
