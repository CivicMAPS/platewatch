/**
 * Android app updates (owner 10/12/2026, docs/ANDROID-RELEASES.md).
 *
 * Two kinds:
 * - Live web updates: screens and rules, downloaded from the PlateWatch server and applied the next
 *   time the app is backgrounded or restarted. A bundle that does not start rolls back by itself
 *   (CapacitorUpdater appReadyTimeout, capacitor.config.ts). Only offered to an APK whose native layer
 *   matches the one the bundle was built against (nativeHash, scripts/native-hash.mjs).
 * - New APKs: offered with an "Install update" prompt, signed with the same release key, unless the
 *   device management (Intune) says APKs are managed (src/lib/updatePolicy.ts).
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { mayLiveUpdate, mayOfferApk, resolveUpdatePolicy, readManagedConfig, type ServerUpdateDefaults, type UpdatePolicy } from './updatePolicy';

export interface ReleaseInfo {
  apk: { version: string; versionCode: number; sha256: string; size: number; signerSha256: string; url: string } | null;
  web: { build: number; sha256: string; size: number; nativeHash: string; url: string } | null;
  publishedAt: string | null;
  defaults: ServerUpdateDefaults;
}

export interface Installed {
  versionCode: number;
  nativeHash: string;
  /** The web build now running (__APP_BUILD__.number of the running code). */
  webBuild: number;
  signerSha256?: string;
}

export interface UpdatePlan {
  apk: ReleaseInfo['apk'];
  web: ReleaseInfo['web'];
}

/** What to offer: pure, so it is tested without a phone. */
export function planUpdate(r: ReleaseInfo | null, installed: Installed, policy: UpdatePolicy, android = true): UpdatePlan {
  const apk = r?.apk && mayOfferApk(policy, android) && r.apk.versionCode > installed.versionCode
    // A release signed with another key cannot install over this one: offer nothing rather than fail.
    && (!installed.signerSha256 || !r.apk.signerSha256 || norm(installed.signerSha256) === norm(r.apk.signerSha256))
    ? r.apk : null;
  // A newer APK replaces the web layer anyway (resetWhenUpdate), and a bundle for another native layer must never load.
  const web = !apk && r?.web && mayLiveUpdate(policy, android) && installed.nativeHash !== 'dev'
    && r.web.nativeHash === installed.nativeHash && r.web.build > installed.webBuild
    ? r.web : null;
  return { apk, web };
}

const norm = (s: string) => s.replace(/[^0-9a-f]/gi, '').toLowerCase();

/** Resolves a server path against the backend URL; refuses anything but https. */
export function releaseUrl(base: string, path: string): string {
  const u = new URL(path, base.replace(/\/+$/, '') + '/');
  if (u.protocol !== 'https:') throw new Error('Updates are only downloaded over https.');
  return u.toString();
}

interface AppUpdatePlugin {
  getInfo(): Promise<{ versionName: string; versionCode: number; nativeHash: string; signerSha256: string; canInstall: boolean }>;
  openInstallSettings(): Promise<void>;
  install(o: { url: string; sha256: string; size: number }): Promise<void>;
  addListener(e: 'progress', cb: (p: { received: number; size: number }) => void): Promise<PluginListenerHandle>;
}
const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');

const android = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
const updater = () => import('@capgo/capacitor-updater').then((m) => m.CapacitorUpdater);

/** Call early on every launch: a live bundle that never reports ready is rolled back. */
export async function markAppReady(): Promise<void> {
  if (!android()) return;
  try { await (await updater()).notifyAppReady(); } catch { /* the built-in bundle needs nothing */ }
}

export interface UpdateStatus {
  checkedAt?: number;
  policy?: UpdatePolicy;
  installed?: Installed & { versionName: string; canInstall: boolean };
  apk?: ReleaseInfo['apk'];
  /** A live web update has been downloaded and applies at the next restart. */
  webPending?: number;
  error?: string;
  installing?: { received: number; total: number };
}

let status: UpdateStatus = {};
const listeners = new Set<() => void>();
export const updateStatus = (): UpdateStatus => status;
export function onUpdateStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function set(patch: Partial<UpdateStatus>): void {
  status = { ...status, ...patch };
  for (const fn of listeners) fn();
}

let checking: Promise<UpdateStatus> | undefined;

/** Asks the server what is published, downloads a live web update if one applies, and records any APK to offer. */
export function checkForUpdates(backendUrl: string | undefined): Promise<UpdateStatus> {
  if (!android() || !backendUrl?.trim()) return Promise.resolve(status);
  checking ??= (async () => {
    try {
      const info = await AppUpdate.getInfo();
      const res = await fetch(releaseUrl(backendUrl, '/api/app/release'), { cache: 'no-store' });
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      const release = (await res.json()) as ReleaseInfo;
      const policy = resolveUpdatePolicy(await readManagedConfig(), release.defaults);
      const installed = { versionCode: info.versionCode, nativeHash: info.nativeHash, webBuild: __APP_BUILD__.number ?? 0, signerSha256: info.signerSha256, versionName: info.versionName, canInstall: info.canInstall };
      const plan = planUpdate(release, installed, policy);
      set({ checkedAt: Date.now(), policy, installed, apk: plan.apk, error: undefined });
      if (plan.web && status.webPending !== plan.web.build) {
        const u = await updater();
        const bundle = await u.download({ url: releaseUrl(backendUrl, plan.web.url), version: String(plan.web.build), checksum: plan.web.sha256 });
        await u.next({ id: bundle.id });
        set({ webPending: plan.web.build });
      }
    } catch (e) {
      set({ checkedAt: Date.now(), error: (e as Error).message || 'Update check failed.' });
    } finally {
      checking = undefined;
    }
    return status;
  })();
  return checking;
}

export class InstallNotAllowed extends Error {}

/** Downloads, verifies and opens the Android installer for the offered APK. */
export async function installApk(backendUrl: string): Promise<void> {
  const apk = status.apk;
  if (!apk) return;
  const sub = await AppUpdate.addListener('progress', (p) => set({ installing: { received: p.received, total: p.size } }));
  try {
    set({ installing: { received: 0, total: apk.size } });
    await AppUpdate.install({ url: releaseUrl(backendUrl, apk.url), sha256: apk.sha256, size: apk.size });
  } catch (e) {
    if ((e as { code?: string }).code === 'install_not_allowed') throw new InstallNotAllowed('Allow PlateWatch to install updates, then try again.');
    throw e;
  } finally {
    await sub.remove();
    set({ installing: undefined });
  }
}

export const openInstallSettings = (): Promise<void> => AppUpdate.openInstallSettings();

/** On launch and each time the app returns to the foreground, at most every 30 minutes. */
export function installUpdateChecks(url: () => string | undefined, onApk: (version: string) => void): void {
  if (!android()) return;
  let last = 0;
  let offered: number | undefined;
  const run = async () => {
    if (Date.now() - last < 30 * 60_000 || !url()?.trim()) return;
    last = Date.now();
    const s = await checkForUpdates(url());
    if (s.apk && offered !== s.apk.versionCode) {
      offered = s.apk.versionCode;
      onApk(s.apk.version);
    }
  };
  void run();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void run(); });
  window.addEventListener('online', () => void run());
}
