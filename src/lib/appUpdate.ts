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
import { logDiagAlways } from './diagnostics';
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
// Field test 12/12/2026: a Capacitor plugin is a Proxy that answers every property, `then` included.
// Resolving a promise with it calls a native "then" that never answers, so the promise never settled
// and every live update stalled. The plugin is returned wrapped in an object, never on its own.
const updater = async () => ({ plugin: (await import('@capgo/capacitor-updater')).CapacitorUpdater });

/** Call early on every launch: a live bundle that never reports ready is rolled back. */
export async function markAppReady(): Promise<void> {
  if (!android()) return;
  // Owner 12/12/2026: each startup step is recorded with a time limit, so a call into the updater
  // that never answers (a live bundle is rolled back after 10 s without it) is named in diagnostics.
  const webBuild = __APP_BUILD__.number ?? 0;
  let step = 'load updater';
  try {
    void logDiagAlways('update_launch_start', { webBuild });
    const { plugin: u } = await withTimeout(updater(), 5_000, step);
    step = 'notifyAppReady';
    await withTimeout(u.notifyAppReady(), 5_000, step);
    step = 'current bundle';
    const cur = await withTimeout(u.current(), 5_000, step);
    void logDiagAlways('update_launch', { webBuild, bundle: cur?.bundle?.version ?? null, bundleStatus: cur?.bundle?.status ?? null, native: cur?.native ?? null });
    // Field test 12/12/2026 (1.5.3 → 1.5.4): the update downloaded and was staged, but after closing
    // and reopening the app the built-in bundle was still running, and nothing from the new bundle
    // was logged. The updater only applies a staged bundle when the app goes to the background, then
    // reloads it there; a bundle that cannot report ready in time is rolled back. A rolled-back bundle
    // is now recorded, and a staged bundle is applied here, at launch, in the foreground.
    step = 'failed update';
    const failed = await withTimeout(u.getFailedUpdate(), 5_000, step);
    if (failed?.bundle) void logDiagAlways('update_rolled_back', { webBuild, bundle: failed.bundle.id, version: failed.bundle.version, status: failed.bundle.status });
    step = 'staged update';
    const next = await withTimeout(u.getNextBundle(), 5_000, step);
    if (next) void logDiagAlways('update_next', { webBuild, bundle: next.id, version: next.version, status: next.status });
    if (shouldApplyAtLaunch(next, cur?.bundle?.id, webBuild)) {
      step = 'apply staged update';
      void logDiagAlways('update_apply', { webBuild, bundle: next!.id, version: next!.version });
      await withTimeout(u.set({ id: next!.id }), 10_000, step);
    }
  } catch (e) {
    void logDiagAlways('update_launch_error', { webBuild, step, message: (e as Error).message });
  }
}

/** A staged bundle is applied at launch when it is newer than the running code and has not failed. */
export function shouldApplyAtLaunch(next: { id: string; version: string; status: string } | null | undefined, currentId: string | undefined, webBuild: number): boolean {
  if (!next || next.id === currentId || next.status === 'error' || next.status === 'deleting') return false;
  const build = Number(next.version);
  return Number.isFinite(build) && build > webBuild;
}

/** Rejects when `p` has not settled after `ms`, naming the step that stalled. */
export function withTimeout<T>(p: Promise<T>, ms: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${step}: no answer after ${Math.round(ms / 1000)} s.`)), ms); }),
  ]);
}

/** Time limits for each step of a check (owner 12/12/2026: a check must never hang silently). */
export const UPDATE_LIMITS = { info: 10_000, release: 20_000, managed: 5_000, downloadIdle: 60_000, downloadTotal: 5 * 60_000 };

export type UpdateStep = 'device' | 'server' | 'policy' | 'download' | 'stage';
export const UPDATE_STEP_TEXT: Record<UpdateStep, string> = {
  device: 'Reading this device',
  server: 'Asking the PlateWatch server',
  policy: 'Reading device management',
  download: 'Downloading the update',
  stage: 'Preparing the update',
};

export interface UpdateStatus {
  checkedAt?: number;
  policy?: UpdatePolicy;
  installed?: Installed & { versionName: string; canInstall: boolean };
  apk?: ReleaseInfo['apk'];
  /** A live web update has been downloaded and applies at the next restart. */
  webPending?: number;
  /** The updater's id for the staged bundle, applied by applyStagedUpdate. */
  stagedId?: string;
  /** A check in progress: its current step and, while downloading, the percentage. */
  busy?: { step: UpdateStep; percent?: number };
  /** The web build the server offers (shown beside the one running). */
  offeredBuild?: number;
  /** Why no live update was offered, when the server has one. */
  skipped?: string;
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

/** Why a published live update was not offered to this device (shown and logged). */
export function skipReason(r: ReleaseInfo, installed: Installed, policy: UpdatePolicy, plan: UpdatePlan, android = true): string | undefined {
  if (!r.web || plan.web) return undefined;
  if (plan.apk) return 'A new Android version replaces it.';
  if (!mayLiveUpdate(policy, android)) return 'Live updates are off for this device.';
  if (installed.nativeHash === 'dev') return 'This is a development build.';
  if (r.web.nativeHash !== installed.nativeHash) return 'Built for another Android version: install the current APK.';
  return undefined; // Already on this build or newer.
}

/** Asks the server what is published, downloads a live web update if one applies, and records any APK to offer. */
export function checkForUpdates(backendUrl: string | undefined): Promise<UpdateStatus> {
  if (!android() || !backendUrl?.trim()) return Promise.resolve(status);
  checking ??= (async () => {
    let step: UpdateStep = 'device';
    const at = (s: UpdateStep, percent?: number) => { step = s; set({ busy: { step: s, percent } }); };
    let sub: PluginListenerHandle | undefined;
    try {
      set({ error: undefined, skipped: undefined });
      void logDiagAlways('update_check', { webBuild: __APP_BUILD__.number ?? 0 });
      at('device');
      const info = await withTimeout(AppUpdate.getInfo(), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.device);
      at('server');
      const res = await withTimeout(fetch(releaseUrl(backendUrl, '/api/app/release'), { cache: 'no-store' }), UPDATE_LIMITS.release, UPDATE_STEP_TEXT.server);
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      const release = (await withTimeout(res.json(), UPDATE_LIMITS.release, UPDATE_STEP_TEXT.server)) as ReleaseInfo;
      at('policy');
      // A timeout stops the check: assuming an unmanaged device could override Intune's update policy.
      const managed = await withTimeout(readManagedConfig(), UPDATE_LIMITS.managed, UPDATE_STEP_TEXT.policy);
      const policy = resolveUpdatePolicy(managed, release.defaults);
      const installed = { versionCode: info.versionCode, nativeHash: info.nativeHash, webBuild: __APP_BUILD__.number ?? 0, signerSha256: info.signerSha256, versionName: info.versionName, canInstall: info.canInstall };
      const plan = planUpdate(release, installed, policy);
      const skipped = skipReason(release, installed, policy, plan);
      void logDiagAlways('update_plan', {
        versionCode: info.versionCode, webBuild: installed.webBuild, native: info.nativeHash.slice(0, 12),
        offeredApk: release.apk?.versionCode ?? null, offeredWeb: release.web?.build ?? null, offeredNative: release.web?.nativeHash.slice(0, 12) ?? null,
        apk: !!plan.apk, web: plan.web?.build ?? null, skipped: skipped ?? null,
      });
      set({ policy, installed, apk: plan.apk, offeredBuild: release.web?.build, skipped });
      if (plan.web && status.webPending !== plan.web.build) {
        at('download', 0);
        const { plugin: u } = await withTimeout(updater(), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.download);
        // Already downloaded and staged (an earlier check, before a restart): not downloaded again.
        const staged = await withTimeout(u.getNextBundle(), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.download);
        if (staged && staged.version === String(plan.web.build) && staged.status !== 'error' && staged.status !== 'deleting') {
          set({ webPending: plan.web.build, stagedId: staged.id });
          set({ checkedAt: Date.now(), busy: undefined });
          return status;
        }
        // Fails the step when no progress arrives for a minute, or the whole download runs too long.
        let idle: ReturnType<typeof setTimeout> | undefined;
        let failIdle: (e: Error) => void = () => {};
        const stalled = new Promise<never>((_, reject) => { failIdle = reject; });
        const kick = () => {
          clearTimeout(idle);
          idle = setTimeout(() => failIdle(new Error(`${UPDATE_STEP_TEXT.download}: no progress for ${UPDATE_LIMITS.downloadIdle / 1000} s.`)), UPDATE_LIMITS.downloadIdle);
        };
        let logged = -1;
        sub = await withTimeout(u.addListener('download', (d: { percent: number }) => {
          kick();
          at('download', d.percent);
          const bucket = Math.floor(d.percent / 25) * 25;
          if (bucket > logged) { logged = bucket; void logDiagAlways('update_download', { build: plan.web!.build, percent: d.percent }); }
        }), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.download);
        kick();
        try {
          const bundle = await withTimeout(
            Promise.race([u.download({ url: releaseUrl(backendUrl, plan.web.url), version: String(plan.web.build), checksum: plan.web.sha256 }), stalled]),
            UPDATE_LIMITS.downloadTotal, UPDATE_STEP_TEXT.download,
          );
          at('stage');
          await withTimeout(u.next({ id: bundle.id }), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.stage);
          void logDiagAlways('update_staged', { build: plan.web.build, bundle: bundle.id });
          set({ webPending: plan.web.build, stagedId: bundle.id });
        } finally {
          clearTimeout(idle);
        }
      }
      set({ checkedAt: Date.now(), busy: undefined });
    } catch (e) {
      const message = (e as Error).message || 'Update check failed.';
      void logDiagAlways('update_error', { step, message });
      set({ checkedAt: Date.now(), busy: undefined, error: message });
    } finally {
      void sub?.remove();
      checking = undefined;
    }
    return status;
  })();
  return checking;
}

/** Applies the downloaded update now: the app reloads into it (the officer's "Restart now"). */
export async function applyStagedUpdate(): Promise<void> {
  const id = status.stagedId;
  if (!android() || !id) return;
  void logDiagAlways('update_apply', { webBuild: __APP_BUILD__.number ?? 0, bundle: id, version: String(status.webPending ?? ''), source: 'button' });
  const { plugin: u } = await withTimeout(updater(), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.stage);
  await withTimeout(u.set({ id }), UPDATE_LIMITS.info, UPDATE_STEP_TEXT.stage);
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
