/**
 * Hardware SOS shortcut (WS3 1.3, owner decision OQ26-4 / OQ33-2): on the Android app, three
 * presses of volume-down within 2 s raise Code 1 through the same path as the on-screen SOS. The
 * native side (MainActivity + HardwareSos) detects the pattern and vibrates; this listens for it.
 * An open patrol overlay is closed so the Code 1 banner is visible.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { hasPatrol, patrol } from './patrol';
import { raiseCode1 } from './safety';

interface HardwareSosPlugin {
  addListener(event: 'sos', fn: () => void): Promise<PluginListenerHandle>;
}

const hardwareSos = registerPlugin<HardwareSosPlugin>('HardwareSos');

export async function installHardwareSos(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('HardwareSos')) return;
  await hardwareSos.addListener('sos', () => {
    void raiseCode1({ cause: 'duress_hardware' });
    if (hasPatrol()) void patrol.stop().catch(() => undefined);
  });
}
