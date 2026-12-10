/**
 * How the Android app gets updates (owner 10/12/2026). Two kinds of update:
 * - APK: a new signed Android release, needed for native changes (printing, alarms, camera,
 *   permissions). Either offered in the app ("in_app") or installed by the council's device
 *   management, e.g. Microsoft Intune ("managed"), in which case the app never offers one.
 * - Live (web) updates: the app's screens and rules, downloaded between APK releases.
 *
 * A council's device management sets the policy through Android managed configuration
 * (res/xml/app_restrictions.xml, read by the ManagedConfig plugin). It wins over the server's
 * default for the council, which wins over the built-in default. The browser app always updates
 * from the web and has no APK, so none of this applies there.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type ApkUpdates = 'in_app' | 'managed';
export type PolicySource = 'device-management' | 'server' | 'default';

/** As the ManagedConfig plugin reports it. Keys are absent when the device management did not set them. */
export interface ManagedConfigValues {
  managed: boolean;
  apkUpdates?: string;
  webUpdates?: boolean;
}

/** The council's default, from the server (not served yet: undefined until it is). */
export interface ServerUpdateDefaults {
  apkUpdates?: string;
  webUpdates?: boolean;
}

export interface UpdatePolicy {
  /** The device is under device management that set at least one PlateWatch key. */
  managed: boolean;
  apkUpdates: ApkUpdates;
  apkUpdatesFrom: PolicySource;
  webUpdates: boolean;
  webUpdatesFrom: PolicySource;
}

const isApkUpdates = (v: unknown): v is ApkUpdates => v === 'in_app' || v === 'managed';

/** Device management first, then the server's default, then the built-in default. Unknown values are ignored. */
export function resolveUpdatePolicy(device?: ManagedConfigValues | null, server?: ServerUpdateDefaults | null): UpdatePolicy {
  const managed = !!device?.managed;
  const [apkUpdates, apkUpdatesFrom]: [ApkUpdates, PolicySource] =
    managed && isApkUpdates(device?.apkUpdates) ? [device.apkUpdates, 'device-management']
    : isApkUpdates(server?.apkUpdates) ? [server.apkUpdates, 'server']
    : ['in_app', 'default'];
  const [webUpdates, webUpdatesFrom]: [boolean, PolicySource] =
    managed && typeof device?.webUpdates === 'boolean' ? [device.webUpdates, 'device-management']
    : typeof server?.webUpdates === 'boolean' ? [server.webUpdates, 'server']
    : [true, 'default'];
  return { managed, apkUpdates, apkUpdatesFrom, webUpdates, webUpdatesFrom };
}

/** Whether the app itself may offer a new APK: only the Android app, and only when the policy is in_app. */
export const mayOfferApk = (p: UpdatePolicy, android = isAndroidApp()): boolean => android && p.apkUpdates === 'in_app';

/** Whether the app may download live updates: only the Android app (the browser app updates from the web anyway). */
export const mayLiveUpdate = (p: UpdatePolicy, android = isAndroidApp()): boolean => android && p.webUpdates;

interface ManagedConfigPlugin {
  get(): Promise<ManagedConfigValues>;
  addListener(event: 'change', cb: (v: ManagedConfigValues) => void): Promise<PluginListenerHandle>;
}

const managedConfig = registerPlugin<ManagedConfigPlugin>('ManagedConfig');

export const isAndroidApp = (): boolean => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

/** The device's managed configuration; null in a browser, or if an older APK has no ManagedConfig plugin. */
export async function readManagedConfig(): Promise<ManagedConfigValues | null> {
  if (!isAndroidApp()) return null;
  try {
    return await managedConfig.get();
  } catch {
    return null;
  }
}

export async function currentUpdatePolicy(server?: ServerUpdateDefaults | null): Promise<UpdatePolicy> {
  return resolveUpdatePolicy(await readManagedConfig(), server);
}

/** Calls back when the device management changes the configuration (Android app only). */
export async function onManagedConfigChange(cb: (v: ManagedConfigValues) => void): Promise<() => void> {
  if (!isAndroidApp()) return () => {};
  try {
    const h = await managedConfig.addListener('change', cb);
    return () => void h.remove();
  } catch {
    return () => {};
  }
}

const SOURCE_TEXT: Record<PolicySource, string> = {
  'device-management': "set by your organisation's device management",
  server: "your council's setting",
  default: 'default',
};

/** One line per kind of update, for Settings and the diagnostics export. */
export function describeUpdatePolicy(p: UpdatePolicy): { apk: string; web: string } {
  return {
    apk: `${p.apkUpdates === 'managed' ? 'Installed by device management (the app does not offer new versions)' : 'Offered in the app'} (${SOURCE_TEXT[p.apkUpdatesFrom]})`,
    web: `${p.webUpdates ? 'On' : 'Off'} (${SOURCE_TEXT[p.webUpdatesFrom]})`,
  };
}
