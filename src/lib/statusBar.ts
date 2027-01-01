/**
 * Android's clock, signal and battery icons (owner 01/01/2027: "practically invisible"). Android
 * colours them for the phone's own light or dark mode, but they sit on PlateWatch's navy bar, so the
 * app sets them: white, except on the flashing amber of the hot-list pop-up in the light theme.
 */
import { Capacitor, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';

export type StatusIcons = 'white' | 'dark';

/** The icon colour for the screen showing. `hotPopup`: the amber pop-up is on top of everything. */
export const statusIconsFor = (hotPopup: boolean, theme: 'light' | 'dark'): StatusIcons => (hotPopup && theme === 'light' ? 'dark' : 'white');

let set: StatusIcons | null = null;

/** Called on every redraw of the safety overlay: only a change crosses to Android. */
export function setStatusIcons(icons: StatusIcons): void {
  if (icons === set || !Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('SystemBars')) return;
  set = icons;
  // Capacitor names the style for the bar behind the icons: Dark = white icons.
  const style = icons === 'white' ? SystemBarsStyle.Dark : SystemBarsStyle.Light;
  SystemBars.setStyle({ style, bar: SystemBarType.StatusBar }).catch((e: unknown) => {
    if (set === icons) set = null;
    console.warn('[status bar]', e);
  });
}
