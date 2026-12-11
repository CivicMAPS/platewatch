import { html, nothing } from 'lit-html';
import { PLATE_STATE_CODES } from '../../lib/plate';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { createBackup, restoreBackup, restoreSummary } from '../../lib/backup';
import { parseImportFile } from '../../lib/importer';
import { manualPermitFlag, observedPermitKeys } from '../../lib/permitList';
import { countDismissed, enqueueAll, purgeScansOlderThan, putPermitFlags } from '../../lib/db';
import { BackendError, backendSettingsChanged, backendState, holdSync, onBackendChange, registerDevice, syncNow, testConnection } from '../../lib/backend';
import { clearDiagnostics, countDiagnostics, diagnosticsExport } from '../../lib/diagnostics';
import { auditExport, auditTrailEnabled } from '../../lib/audit';
import { saveFile } from '../../lib/files';
import { formatLatLng, geo, type GeoState } from '../../lib/geo';
import { hasPatrol, patrol } from '../../lib/patrol';
import { warmUpOcr } from '../../lib/ocr';
import { deviceTimeZone, formatStamp } from '../../lib/time';
import type { App, View } from '../app';
import type { PlateFlag } from '../../lib/types';
import { banner, header, icon, page, spinner, statusPill } from '../components';
import { offlineMaps } from '../offlineMaps';
import { LEAD_MAX_MIN, LEAD_MIN_MIN, leadMinutes } from '../../lib/segmentAlarm';
import { councilName } from '../../lib/listIndex';
import { canPrint, choosePrinter, chosenPrinter, pairedPrinters, type PairedPrinter } from '../../lib/printer';
import { checkForUpdates, installApk, InstallNotAllowed, onUpdateStatus, openInstallSettings, updateStatus } from '../../lib/appUpdate';
import { currentUpdatePolicy, describeUpdatePolicy, isAndroidApp, onManagedConfigChange, type UpdatePolicy } from '../../lib/updatePolicy';
import { alarmPermissions, openAlarmSettings } from '../../lib/segmentAlarmRuntime';
import { canImportOnDevice, canRemoveTagsOnDevice, policyContext } from '../../lib/listPolicy';


type PermState = PermissionState | 'unknown';

async function permission(name: 'camera' | 'geolocation'): Promise<PermState> {
  try {
    const r = await navigator.permissions.query({ name: name as PermissionName });
    return r.state;
  } catch {
    return 'unknown';
  }
}

/** Why a typed backend address cannot be used, or null. Plain http only for local test servers. */
export function backendUrlProblem(url: string): string | null {
  if (!url) return 'Enter the server URL, for example https://platewatch.civicmaps.com.au.';
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'The server URL is not a web address. It starts with https://.';
  }
  const local = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|\[::1\])$/.test(u.hostname);
  if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return null;
  return 'The server URL must start with https://.';
}

/** A connection check's failure, in words an officer can act on. */
export function backendFailure(e: unknown): string {
  if (e instanceof BackendError) {
    if (e.status === 401) return 'The server did not accept this token. Check the access token or device token and save again.';
    if (e.code === 'revoked') return 'This device’s key was revoked on this server. A supervisor re-approves it in CommandMAPS (Devices).';
    if (e.status === 403) return `The server refused this device: ${e.message}`;
    if (e.status === 404) return 'This address answered, but it is not a PlateWatch server. Check the server URL.';
  }
  return (e as Error)?.message || 'The connection check failed.';
}

export function settingsView(_p: Record<string, string>, app: App): View {
  const importRef = createRef<HTMLInputElement>();
  let cameraPerm: PermState = 'unknown';
  let geoPerm: PermState = 'unknown';
  let androidPermissions: Awaited<ReturnType<typeof patrol.permissionHealth>> | null = null;
  let alarmPerms: Awaited<ReturnType<typeof alarmPermissions>> = null;
  let storage: { usage: number; quota: number; persisted: boolean } | null = null;
  let ocrState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  let geoState: GeoState = { status: 'idle' };
  let geoTesting = false;
  let busy = false;
  let unsubGeo: (() => void) | null = null;
  let unsubBackend: (() => void) | null = null;
  let backendTest: { tone: 'active' | 'pending' | 'alert'; text: string } | null = null;
  let diagCount = 0;
  /** Zebra printer for the street notice (owner 09/12/2026). */
  let printer: PairedPrinter | undefined;
  let printers: PairedPrinter[] | null = null;
  let printerError = '';
  /** Owner 10/12/2026: APK and live updates, in app or by device management (Intune). */
  let updatePolicy: UpdatePolicy | undefined;
  let unsubUpdates: (() => void) | undefined;
  const appUpdates = () => {
    const u = updateStatus();
    const policy = u.policy ?? updatePolicy;
    const url = app.settings.backendUrl?.trim();
    const install = async () => {
      if (!url) return;
      try {
        await installApk(url);
      } catch (e) {
        if (e instanceof InstallNotAllowed) {
          app.toast(e.message, 'warn', 6000);
          await openInstallSettings();
        } else app.toast((e as Error).message || 'The update could not be installed.', 'error');
      }
    };
    return html`
      ${policy
        ? html`<p class="text-sm">New Android versions: <strong data-testid="apk-updates">${describeUpdatePolicy(policy).apk}</strong></p>
          <p class="text-sm">Live updates to screens and rules: <strong data-testid="web-updates">${describeUpdatePolicy(policy).web}</strong></p>`
        : nothing}
      ${u.apk
        ? html`<p class="text-sm" data-testid="apk-available">PlateWatch ${u.apk.version} is ready to install (${Math.round(u.apk.size / 1e6)} MB).</p>
          <button type="button" class="btn-primary" data-testid="apk-install" ?disabled=${!!u.installing} @click=${install}>
            ${u.installing ? `Downloading… ${Math.floor((100 * u.installing.received) / Math.max(1, u.installing.total))}%` : 'Install update'}
          </button>`
        : nothing}
      ${u.webPending ? html`<p class="text-sm" data-testid="web-pending">An update to screens and rules is downloaded. It applies the next time PlateWatch is restarted.</p>` : nothing}
      ${u.error ? html`<p class="text-xs text-neutral-600" data-testid="update-error">Last check: ${u.error}</p>` : nothing}
      ${url
        ? html`<button type="button" class="btn-ghost" data-testid="update-check" @click=${() => void checkForUpdates(url)}>Check for updates</button>`
        : html`<p class="text-xs text-neutral-600">Updates are checked once the PlateWatch server is set up below.</p>`}
      ${u.checkedAt && !u.error && !u.apk && !u.webPending ? html`<p class="text-xs text-neutral-600" data-testid="update-current">Up to date.</p>` : nothing}`;
  };
  let unsubManaged: (() => void) | undefined;
  const maps = offlineMaps(app);
  let dismissedCount = 0;
  /** Add the Dismissed list to the next export (off by default; it carries evidence images). */
  let includeDismissed = false;

  const refresh = async () => {
    [cameraPerm, geoPerm, androidPermissions] = await Promise.all([
      permission('camera'), permission('geolocation'),
      hasPatrol() ? patrol.permissionHealth().catch(() => null) : Promise.resolve(null),
    ]);
    alarmPerms = await alarmPermissions();
    diagCount = await countDiagnostics().catch(() => 0);
    dismissedCount = await countDismissed().catch(() => 0);
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      storage = { usage: e.usage ?? 0, quota: e.quota ?? 0, persisted: (await navigator.storage.persisted?.()) ?? false };
    }
    app.update();
  };

  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  const permChip = (s: PermState) => {
    if (s === 'granted') return statusPill('permit_valid', 'Granted');
    if (s === 'denied') return statusPill('not_valid', 'Denied');
    return statusPill('not_in_force', s === 'prompt' ? 'Not yet asked' : s);
  };

  const exportBackup = async (includeScans: boolean) => {
    busy = true;
    app.update();
    try {
      const withDismissed = includeDismissed && dismissedCount > 0;
      const blob = await createBackup(includeScans, __APP_VERSION__, { includeDismissed: withDismissed });
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_platewatch-${includeScans ? 'full' : 'lists'}${withDismissed ? '+dismissed' : ''}.json`;
      await saveFile(blob, name, 'PlateWatch backup');
    } catch (e) {
      app.toast(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      busy = false;
      app.update();
    }
  };

  const exportDiagnostics = async () => {
    busy = true;
    app.update();
    try {
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_platewatch-diagnostics.json`;
      await saveFile(await diagnosticsExport(__APP_VERSION__, __APP_BUILD__), name, 'PlateWatch diagnostics');
    } catch (e) {
      app.toast(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      busy = false;
      app.update();
    }
  };

  /** Audit trail build only: the hash-chained infringement record (it cannot be cleared here). */
  const exportAudit = async () => {
    busy = true;
    app.update();
    try {
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_platewatch-audit.json`;
      await saveFile(await auditExport(__APP_VERSION__, __APP_BUILD__), name, 'PlateWatch audit trail');
    } catch (e) {
      app.toast(`Export failed: ${(e as Error).message}`, 'error');
    } finally {
      busy = false;
      app.update();
    }
  };

  const clearDiag = async () => {
    const ok = await app.confirm({
      title: 'Clear diagnostics',
      body: `Delete ${diagCount} diagnostic event(s) from this device? Export them first if you need them.`,
      confirmLabel: 'Clear',
      danger: true,
    });
    if (!ok) return;
    await clearDiagnostics();
    await refresh();
  };

  /** A disability & PX2 permits CSV picked here (not a backup): its permits join the permit list. */
  const importPermitsCsv = async (file: File) => {
    busy = true;
    app.update();
    try {
      const now = Date.now();
      const r = parseImportFile(await file.text(), file.name, now);
      if (r.kind !== 'permits-csv') throw new Error('Not a PlateWatch backup or a disability & PX2 permits CSV.');
      const permits = r.permits ?? [];
      const removed: PlateFlag[] = [];
      const kept = await putPermitFlags(permits.map((p) => manualPermitFlag(p, now)), {
        keepProtected: !canRemoveTagsOnDevice(policyContext()),
        observed: observedPermitKeys(permits), onRemoved: (f) => removed.push(f),
      });
      const added = permits.length - kept.length - removed.length;
      const skipped = r.issues.length ? ` ${r.issues.length} row(s) not imported: ${r.issues.slice(0, 3).map((i) => `${i.row ? `row ${i.row}: ` : ''}${i.message}`).join(' ')}` : '';
      const protectedNote = kept.length ? ` ${kept.length} left as tagged (changed in CommandMAPS): ${kept.map((f) => f.plate).join(', ')}.` : '';
      const removedNote = removed.length ? ` ${removed.length} not added: removed on this device after the observation (${removed.map((f) => f.plate).join(', ')}).` : '';
      app.toast(`Imported ${added} disability/PX2 permit(s) to the permit list.${protectedNote}${removedNote}${skipped}`, added ? (skipped || protectedNote || removedNote ? 'warn' : 'success') : 'error');
    } catch (e) {
      app.toast(`Import failed: ${(e as Error).message}`, 'error');
    } finally {
      busy = false;
      await refresh();
    }
  };

  const importBackup = async (file: File) => {
    if (/\.(csv|txt)$/i.test(file.name) || file.type === 'text/csv') {
      // The same rule as Import lists: in EnforcementMAPS, bulk imports are made in CommandMAPS.
      if (!canImportOnDevice(policyContext()))
        return app.toast('Permit files are imported in CommandMAPS. Add a single permit from Home → Disability & PX2 permits.', 'error');
      return importPermitsCsv(file);
    }
    const merge = await app.confirm({
      title: 'Import backup',
      body: 'Merge keeps existing lists and adds/updates from the file.\nReplace deletes everything on this device first.',
      confirmLabel: 'Merge',
      cancelLabel: 'Replace…',
    });
    if (!merge) {
      const sure = await app.confirm({
        title: 'Replace all data?',
        body: 'All lists, scan records and evidence on this device will be deleted and replaced by the backup.',
        confirmLabel: 'Replace',
        danger: true,
      });
      if (!sure) return;
    }
    busy = true;
    app.update();
    try {
      const r = await restoreBackup(file, merge);
      app.toast(restoreSummary(r), 'success');
    } catch (e) {
      app.toast(`Import failed: ${(e as Error).message}`, 'error');
    } finally {
      busy = false;
      await refresh();
    }
  };

  const purgeNow = async () => {
    const days = app.settings.retentionDays || 30;
    const ok = await app.confirm({
      title: `Delete scan records older than ${days} days?`,
      body: 'Evidence images and metadata older than this will be permanently deleted.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    const n = await purgeScansOlderThan(days);
    app.toast(`Deleted ${n} record(s).`, 'success');
    await refresh();
  };

  const testOcr = async () => {
    ocrState = 'loading';
    app.update();
    try {
      await warmUpOcr();
      ocrState = 'ready';
    } catch (e) {
      console.error(e);
      ocrState = 'error';
    }
    app.update();
  };

  const testGps = () => {
    geoTesting = !geoTesting;
    if (geoTesting) geo.start();
    else geo.stop();
    app.update();
    void refresh();
  };

  /** Backend details as typed, saved only with "Save and verify" (null: as saved). */
  let draftUrl: string | null = null;
  let draftToken: string | null = null;
  const draft = () => ({ url: (draftUrl ?? app.settings.backendUrl).trim(), token: (draftToken ?? app.settings.backendToken).trim() });
  const draftDirty = () => {
    const d = draft();
    return d.url !== app.settings.backendUrl.trim() || d.token !== app.settings.backendToken.trim();
  };

  /**
   * Check the saved server and token: the server answers as PlateWatch, and registering the device
   * key (which checks the token) is not refused. Sync starts only once this passes; a refusal keeps
   * it held, so queued work is not sent with details the server does not accept.
   */
  const runBackendTest = async (): Promise<boolean> => {
    backendTest = null;
    busy = true;
    app.update();
    let ok = false;
    try {
      const h = await testConnection();
      if (!h || typeof h !== 'object' || !h.version) throw new BackendError(404, 'not_platewatch', 'not a PlateWatch server');
      const d = await registerDevice();
      if (d.status === 'revoked') throw new BackendError(403, 'revoked', 'device revoked');
      backendTest = d.status === 'pending'
        ? { tone: 'pending', text: `Connected · council ${h.council} · server v${h.version} · device key ${d.keyId} waiting for approval in CommandMAPS` }
        : { tone: 'active', text: `Connected · council ${h.council} · server v${h.version} · device key ${d.keyId} ${d.status}` };
      ok = true;
      holdSync(false);
      void syncNow();
    } catch (e) {
      const refused = e instanceof BackendError && [401, 403, 404].includes(e.status);
      holdSync(refused);
      backendTest = { tone: 'alert', text: `${backendFailure(e)}${refused ? ' Sync is paused until Save and verify succeeds.' : ''}` };
    }
    busy = false;
    app.update();
    return ok;
  };

  /** Save the typed server URL and token, then check them: the server answers and accepts the token. */
  const saveAndVerify = async () => {
    if (busy) return;
    const d = draft();
    const problem = backendUrlProblem(d.url) ?? (d.token ? null : 'Enter the access token or development device token.');
    if (problem) {
      backendTest = { tone: 'alert', text: problem };
      return app.update();
    }
    const url = d.url.replace(/\/+$/, '');
    // Nothing syncs with the new details until they are verified.
    holdSync(true);
    await app.updateSettings({ backendUrl: url, backendToken: d.token });
    draftUrl = null;
    draftToken = null;
    backendSettingsChanged({ sync: false });
    if (await runBackendTest())
      app.toast(backendState().device?.status === 'pending' ? 'Backend saved. This device is waiting for approval in CommandMAPS.' : 'Backend saved and connected.', 'success');
  };

  /** Stop syncing with the saved backend: the URL and token are cleared (queued work stays on the device). */
  const disconnect = async () => {
    if (busy) return;
    const ok = await app.confirm({
      title: 'Disconnect from the backend?',
      body: 'The server URL and token are cleared and this device stops syncing. Records waiting to be sent stay on the device and go up when a backend is saved again.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (!ok) return;
    await app.updateSettings({ backendUrl: '', backendToken: '' });
    draftUrl = null;
    draftToken = null;
    backendTest = null;
    holdSync(false);
    backendSettingsChanged();
    app.toast('Disconnected: this device no longer syncs.', 'success');
    app.update();
  };

  /** PlateWatch backend (docs/BACKEND.md): where the device syncs and how its I-N key stands. */
  const backendSection = () => {
    const s = app.settings;
    const b = backendState();
    const dev = b.device;
    return html`<section class="card mt-4 grid gap-3" data-testid="backend">
      <h2 class="section-title">Backend</h2>
      <p class="text-sm text-neutral-700">Set the server URL and an OIDC access token or a development sign-in token. This connection syncs scans, timings and hot-list events to the PlateWatch backend, sends soft Code 1 alerts to the CommandMAPS console, and issues infringements with numbers signed on this device. Inside EnforcementMAPS the host connection is used instead.</p>
      <label class="block"><span class="field-label">Server URL</span>
        <input class="field font-plate" data-testid="backend-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://platewatch.example.org" .value=${draftUrl ?? s.backendUrl}
          @input=${(e: Event) => { draftUrl = (e.target as HTMLInputElement).value; backendTest = null; app.update(); }}
          @change=${(e: Event) => { draftUrl = (e.target as HTMLInputElement).value; app.update(); }} /></label>
      <label class="block"><span class="field-label">Access token or development device token</span>
        <input class="field font-plate" data-testid="backend-token" type="password" autocomplete="off" spellcheck="false" .value=${draftToken ?? s.backendToken}
          @input=${(e: Event) => { draftToken = (e.target as HTMLInputElement).value; backendTest = null; app.update(); }}
          @change=${(e: Event) => { draftToken = (e.target as HTMLInputElement).value; app.update(); }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void saveAndVerify(); } }} /></label>
      ${draftDirty() ? html`<p class="text-sm text-alert-strong" data-testid="backend-unsaved">Not saved yet: tap Save and verify.</p>` : nothing}
      <button type="button" class="btn-primary" data-testid="backend-save" ?disabled=${busy || (!draft().url && !draft().token)} @click=${() => void saveAndVerify()}>${icon('check')} ${busy ? 'Checking…' : 'Save and verify'}</button>
      ${b.configured ? html`<button type="button" class="btn-ghost" data-testid="backend-disconnect" ?disabled=${busy} @click=${() => void disconnect()}>Disconnect from this backend</button>` : nothing}
      ${b.configured
        ? html`<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt class="text-neutral-600">Device key</dt><dd>${dev ? html`<span class="font-plate">${dev.keyId}</span> ${dev.status === 'approved' ? statusPill('permit_valid', 'Approved') : dev.status === 'revoked' ? statusPill('not_valid', 'Revoked') : statusPill('timing', 'Awaiting approval')}` : '—'}</dd>
            <dt class="text-neutral-600">Waiting to send</dt><dd class="font-plate" data-testid="backend-pending">${b.pending}</dd>
            <dt class="text-neutral-600">Last sync</dt><dd>${b.syncing ? 'syncing…' : b.lastSyncAt ? html`<span class="font-plate">${formatStamp(b.lastSyncAt)}</span>` : 'never'}</dd>
          </dl>
          ${dev && dev.status !== 'approved' ? banner('pending', 'Device key awaiting approval', html`A supervisor approves this device in the console (Devices). Until then infringements are issued and kept on this device; the server accepts their numbers once approved.`) : nothing}
          ${b.lastError ? banner('alert', 'Last sync failed', b.lastError, 'backend-error') : nothing}
          ${!s.officerNumber ? banner('alert', 'Officer number required', 'Set it above: it is needed to acknowledge hot-list alerts and to allocate infringement numbers.') : nothing}`
        : nothing}
      ${backendTest ? banner(backendTest.tone, backendTest.tone === 'active' ? 'Connection OK' : backendTest.tone === 'pending' ? 'Connected · awaiting approval' : 'Connection failed', backendTest.text, 'backend-test-result') : nothing}
      <div class="grid grid-cols-2 gap-2">
        <button type="button" class="btn-secondary" data-testid="backend-test" ?disabled=${busy || !b.configured || draftDirty()} @click=${() => void runBackendTest()}>${icon('refresh')} Test connection</button>
        <button type="button" class="btn-secondary" data-testid="backend-sync" ?disabled=${b.syncing || !b.configured} @click=${() => void syncNow()}>${icon('share')} Sync now</button>
      </div>
      <label class="flex items-center justify-between gap-3">
        <span><span class="block font-medium">Council plate history (all officers)</span><span class="text-sm text-neutral-600">Off for field test. Switch on once the backend serves it.</span></span>
        <input type="checkbox" class="h-6 w-6 accent-primary" data-testid="shared-history" .checked=${s.sharedHistory} @change=${(e: Event) => void app.updateSettings({ sharedHistory: (e.target as HTMLInputElement).checked })} />
      </label>
      <button type="button" class="btn-ghost" ?disabled=${!b.configured} @click=${async () => { const n = await enqueueAll(); app.toast(`${n} record(s) queued for the backend.`, 'info'); void syncNow(); }}>Send every record on this device</button>
      <p class="text-xs text-neutral-500">Scan records include number plates, locations and thumbnails; evidence images are sent only for issued infringements and acknowledged hot-list sightings.</p>
    </section>`;
  };

  return {
    async mount() {
      unsubBackend = onBackendChange(() => app.update());
      unsubGeo = geo.subscribe((s) => {
        geoState = s;
        app.update();
      });
      await refresh();
      void maps.load();
      printer = await chosenPrinter();
      updatePolicy = await currentUpdatePolicy();
      unsubManaged = await onManagedConfigChange(async () => {
        updatePolicy = await currentUpdatePolicy();
        app.update();
      });
      unsubUpdates = onUpdateStatus(() => app.update());
      app.update();
    },
    unmount() {
      unsubBackend?.();
      unsubManaged?.();
      unsubUpdates?.();
      unsubGeo?.();
      if (geoTesting) geo.stop();
    },
    render() {
      const s = app.settings;
      return html`${header({ title: 'Settings', back: () => app.back() })}
        ${page(html`
          <input ${ref(importRef)} type="file" accept="application/json,.json,text/csv,.csv" class="hidden" data-testid="backup-file"
            @change=${(e: Event) => {
              const input = e.target as HTMLInputElement;
              const f = input.files?.[0];
              input.value = '';
              if (f) void importBackup(f);
            }} />

          <section class="card">
            <h2 class="section-title">Device & permissions</h2>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt class="text-neutral-600">Camera</dt><dd>${permChip(androidPermissions ? androidPermissions.camera ? 'granted' : 'denied' : cameraPerm)}</dd>
              <dt class="text-neutral-600">Location</dt><dd>${androidPermissions?.location && !androidPermissions.preciseLocation ? statusPill('verify', 'Approximate only') : permChip(androidPermissions ? androidPermissions.location ? 'granted' : 'denied' : geoPerm)}</dd>
              ${androidPermissions?.notifications !== undefined
                ? html`<dt class="text-neutral-600">Notifications</dt><dd data-testid="perm-notifications">${androidPermissions.notifications ? statusPill('permit_valid', 'On') : statusPill('not_valid', 'Off')}</dd>`
                : nothing}
              ${androidPermissions?.unusedAppRestrictions && androidPermissions.unusedAppRestrictions !== 'unavailable'
                ? html`<dt class="text-neutral-600">Manage app if unused</dt><dd data-testid="perm-unused">${androidPermissions.unusedAppRestrictions === 'off' ? statusPill('permit_valid', 'Off') : statusPill('verify', 'On — turn off')}</dd>`
                : nothing}
              ${alarmPerms
                ? html`<dt class="text-neutral-600">Exact alarms</dt><dd data-testid="perm-exact-alarm">${alarmPerms.exact ? statusPill('permit_valid', 'On') : html`<button type="button" class="underline" @click=${() => void openAlarmSettings('exact')}>${statusPill('verify', 'Off — turn on')}</button>`}</dd>
                  <dt class="text-neutral-600">Full-screen alarm</dt><dd data-testid="perm-full-screen">${alarmPerms.fullScreen ? statusPill('permit_valid', 'On') : html`<button type="button" class="underline" @click=${() => void openAlarmSettings('fullScreen')}>${statusPill('verify', 'Off — turn on')}</button>`}</dd>`
                : nothing}
              <dt class="text-neutral-600">Device time</dt><dd class="font-plate">${formatStamp(Date.now())}</dd>
              <dt class="text-neutral-600">Time zone</dt><dd>${deviceTimeZone()}</dd>
              <dt class="text-neutral-600">Secure context</dt><dd>${window.isSecureContext ? 'Yes' : html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} No — camera and GPS need HTTPS</span>`}</dd>
              ${storage
                ? html`<dt class="text-neutral-600">Storage</dt><dd>${mb(storage.usage)} of ${mb(storage.quota)} · ${storage.persisted ? 'persistent' : html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} may be cleared by the browser</span>`}</dd>`
                : nothing}
            </dl>
            <div class="mt-3 grid grid-cols-2 gap-3">
              <button type="button" class="btn-secondary" @click=${testGps}>${icon('pin')} ${geoTesting ? 'Stop GPS test' : 'Test GPS'}</button>
              <button type="button" class="btn-secondary" @click=${testOcr} ?disabled=${ocrState === 'loading'}>
                ${ocrState === 'loading' ? spinner() : icon('text')} ${ocrState === 'ready' ? 'OCR ready' : ocrState === 'error' ? 'OCR failed — retry' : 'Load OCR'}
              </button>
            </div>
            ${androidPermissions ? html`<button type="button" class="btn-secondary mt-3 w-full" @click=${() => void patrol.openAppSettings()}>Open Android app info</button>` : nothing}
            ${geoTesting
              ? html`<p class="mt-2 text-sm text-neutral-700">
                  ${geoState.status === 'fix' ? html`<span class="font-plate">${formatLatLng(geoState.fix)}</span> · ±${geoState.fix.accuracy.toFixed(1)} m` : geoState.status === 'searching' ? 'Searching for GPS fix…' : 'message' in geoState ? geoState.message : geoState.status}
                </p>`
              : nothing}
            ${storage && !storage.persisted
              ? html`<button type="button" class="btn-secondary mt-3 w-full text-sm" @click=${async () => { await navigator.storage.persist?.(); await refresh(); }}>Request persistent storage</button>`
              : nothing}
          </section>

          <section class="card mt-4 grid gap-3">
            <h2 class="section-title">Display</h2>
            <div class="grid grid-cols-2 gap-2" role="group" aria-label="Theme">
              <button type="button" class="chip-button justify-center" aria-pressed=${s.theme !== 'dark'} data-testid="theme-light" @click=${() => void app.updateSettings({ theme: 'light' })}>Light</button>
              <button type="button" class="chip-button justify-center" aria-pressed=${s.theme === 'dark'} data-testid="theme-dark" @click=${() => void app.updateSettings({ theme: 'dark' })}>Low light</button>
            </div>
            <p class="text-sm text-neutral-600">CivicMAPS light surfaces by default; low light uses the design system's dark theme for night patrols. The camera is always dark.</p>
          </section>

          <section class="card mt-4 grid gap-4">
            <h2 class="section-title">Scanning</h2>
            <label class="flex items-center justify-between gap-3">
              <span><span class="block font-medium">Require GPS fix</span><span class="text-sm text-neutral-600">Block checks without a location</span></span>
              <input type="checkbox" class="h-6 w-6 accent-primary" .checked=${s.requireLocation} @change=${(e: Event) => void app.updateSettings({ requireLocation: (e.target as HTMLInputElement).checked })} />
            </label>
            <label class="block">
              <span class="field-label">Warn when GPS accuracy is worse than (metres)</span>
              <input type="number" class="field" min="3" max="500" inputmode="numeric" .value=${String(s.accuracyWarnMetres)}
                @change=${(e: Event) => void app.updateSettings({ accuracyWarnMetres: Math.max(3, Math.min(500, Math.round(Number((e.target as HTMLInputElement).value) || 25))) })} />
            </label>
            <label class="block">
              <span class="field-label">Default state of registration</span>
              <select class="field" data-testid="default-state" .value=${s.defaultState}
                @change=${(e: Event) => void app.updateSettings({ defaultState: (e.target as HTMLSelectElement).value })}>
                ${PLATE_STATE_CODES.map((c) => html`<option value=${c} ?selected=${c === s.defaultState}>${c}</option>`)}
              </select>
              <span class="text-sm text-neutral-600">Used, and marked inferred, when the state is not read on the plate and the list has no state from its data release.</span>
            </label>
            <label class="block">
              <span class="field-label">Council in use</span>
              <select class="field" data-testid="council" .value=${s.council}
                @change=${(e: Event) => void app.updateSettings({ council: (e.target as HTMLSelectElement).value })}>
                <option value="" ?selected=${!s.council}>Automatic: the loaded lists, then GPS</option>
                ${['com', 'copp'].map((c) => html`<option value=${c} ?selected=${c === s.council}>${councilName(c)}</option>`)}
              </select>
              <span class="text-sm text-neutral-600">Home search uses its payment areas (EasyPark or PayStay) for PA (parking area).</span>
            </label>
            <label class="block">
              <span class="field-label">Segment alarm: minutes before the timings expire</span>
              <select class="field" data-testid="alarm-lead" .value=${String(leadMinutes(s.alarmLeadMinutes))}
                @change=${(e: Event) => void app.updateSettings({ alarmLeadMinutes: leadMinutes(Number((e.target as HTMLSelectElement).value)) })}>
                ${Array.from({ length: (LEAD_MAX_MIN - LEAD_MIN_MIN) / 5 + 1 }, (_, i) => LEAD_MIN_MIN + i * 5).map((m) => html`<option value=${String(m)} ?selected=${m === leadMinutes(s.alarmLeadMinutes)}>${m} min</option>`)}
              </select>
              <span class="text-sm text-neutral-600">Rings that long before the last scan in a segment reaches its allowed time, over the lock screen. Not for a limit this short or shorter (only the Rescan now alarm at expiry). No sound when the timings expire after the restriction ends.</span>
            </label>
            <label class="flex items-center justify-between gap-3">
              <span class="font-medium">Vibration alerts</span>
              <input type="checkbox" class="h-6 w-6 accent-primary" .checked=${s.vibrate} @change=${(e: Event) => void app.updateSettings({ vibrate: (e.target as HTMLInputElement).checked })} />
            </label>
            <label class="flex items-center justify-between gap-3">
              <span class="font-medium">Sound alerts</span>
              <input type="checkbox" class="h-6 w-6 accent-primary" .checked=${s.sound} @change=${(e: Event) => void app.updateSettings({ sound: (e.target as HTMLInputElement).checked })} />
            </label>
          </section>

          ${maps.render()}
          <section class="card mt-4 grid gap-3" data-testid="diagnostics">
            <h2 class="section-title">Field diagnostics</h2>
            <label class="flex items-center justify-between gap-3">
              <span><span class="block font-medium">Record diagnostics</span><span class="text-sm text-neutral-600">Camera, plate reading, GPS, battery and heat measurements for field tests. Shown as DIAG on the camera.</span></span>
              <input type="checkbox" class="h-6 w-6 accent-primary" .checked=${s.diagnostics} @change=${(e: Event) => void app.updateSettings({ diagnostics: (e.target as HTMLInputElement).checked })} />
            </label>
            <p class="text-sm text-neutral-600">${diagCount} event(s) recorded on this device.</p>
            <button type="button" class="btn-secondary" ?disabled=${busy || !diagCount} @click=${() => void exportDiagnostics()}>${icon('share')} Export diagnostics</button>
            <button type="button" class="btn-secondary" ?disabled=${!diagCount} @click=${() => void clearDiag()}>${icon('trash')} Clear diagnostics</button>
            <p class="text-xs text-neutral-500">Diagnostics include number plates, OCR text and locations. They stay on this device unless you export them.</p>
            ${auditTrailEnabled()
              ? html`<button type="button" class="btn-secondary" data-testid="export-audit" ?disabled=${busy} @click=${() => void exportAudit()}>${icon('share')} Export audit trail</button>
                <p class="text-xs text-neutral-500">The infringement audit trail is always recorded in this build and cannot be cleared on the device.</p>`
              : nothing}
          </section>

          <section class="card mt-4 grid gap-3" data-testid="officer">
            <h2 class="section-title">Officer</h2>
            <label class="block"><span class="field-label">Officer number</span>
              <input class="field font-plate" data-testid="officer-number" inputmode="numeric" maxlength="12" autocomplete="off" .value=${s.officerNumber}
                @change=${async (e: Event) => {
                  await app.updateSettings({ officerNumber: (e.target as HTMLInputElement).value.trim() });
                  void syncNow();
                }} /></label>
            <p class="text-xs text-neutral-600">Required to acknowledge hot-list alerts. Development build only: inside EnforcementMAPS the officer number comes from your sign-in.</p>
          </section>

          <section class="card mt-4 grid gap-3" data-testid="printer">
            <h2 class="section-title">Printer</h2>
            <p class="text-sm">Notices print on a Zebra ZQ mobile printer over Bluetooth. Pair it once in Android's Bluetooth settings, then choose it here.</p>
            <p class="text-sm">Printer: <strong data-testid="printer-chosen">${printer ? `${printer.name} (${printer.address})` : 'none chosen'}</strong></p>
            ${canPrint()
              ? html`<button type="button" class="btn-secondary" data-testid="printer-find" @click=${async () => {
                  printerError = '';
                  try {
                    printers = await pairedPrinters();
                  } catch (e) {
                    printerError = (e as Error).message;
                  }
                  app.update();
                }}>Find paired printers</button>
                ${printers && !printers.length ? html`<p class="text-xs text-neutral-700">No paired devices. Turn Bluetooth on and pair the printer in Android's settings first.</p>` : nothing}
                ${printers?.length
                  ? html`<ul class="grid gap-2" data-testid="printer-list">${printers.map(
                      (p) => html`<li><button type="button" class="chip-button w-full justify-start" aria-pressed=${printer?.address === p.address} @click=${async () => {
                        await choosePrinter(p);
                        printer = p;
                        app.update();
                      }}>${p.name} <span class="ml-2 font-plate text-xs text-neutral-600">${p.address}</span></button></li>`,
                    )}</ul>`
                  : nothing}
                ${printer ? html`<button type="button" class="btn-ghost" data-testid="printer-forget" @click=${async () => { await choosePrinter(null); printer = undefined; app.update(); }}>Forget printer</button>` : nothing}
                ${printerError ? banner('alert', 'Printers not listed', printerError) : nothing}`
              : html`<p class="text-xs text-neutral-600">Printing needs the PlateWatch Android app.</p>`}
          </section>

          <section class="card mt-4 grid gap-2" data-testid="app-updates">
            <h2 class="section-title">App updates</h2>
            ${isAndroidApp()
              ? appUpdates()
              : html`<p class="text-sm">This browser app updates itself from the web each time it is opened online.</p>`}
          </section>

          ${backendSection()}

          <section class="card mt-4 grid gap-3" data-testid="list-rules">
            <h2 class="section-title">List rules</h2>
            ${policyContext().mode === 'development'
              ? banner('pending', 'Development build', html`Every list can be imported, created, edited and deleted in PlateWatch. Inside EnforcementMAPS, importing moves to CommandMAPS (team leaders and parking services management, with authorisation); imported lists are read-only on the device; officers create timed lists for the day only.`)
              : banner('pending', 'EnforcementMAPS', html`Lists are imported in CommandMAPS and cannot be edited here. You can create a timed list for today's patrol on segments without paid parking.`)}
            <button type="button" class="btn-secondary" data-testid="settings-tags" @click=${() => app.navigate('/tags')}>${icon('shield')} Disability & PX2 permits</button>
          </section>

          <section class="card mt-4 grid gap-3">
            <h2 class="section-title">Data retention</h2>
            <label class="block">
              <span class="field-label">Auto-delete scan records after (days, 0 = keep)</span>
              <input type="number" class="field" min="0" max="3650" inputmode="numeric" .value=${String(s.retentionDays)}
                @change=${(e: Event) => void app.updateSettings({ retentionDays: Math.max(0, Math.min(3650, Math.round(Number((e.target as HTMLInputElement).value) || 0))) })} />
            </label>
            <button type="button" class="btn-secondary" @click=${purgeNow}>${icon('trash')} Delete old records now</button>
          </section>

          <section class="card mt-4 grid gap-3">
            <h2 class="section-title">Backup</h2>
            <label class="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" class="h-6 w-6 accent-primary" data-testid="include-dismissed" .checked=${includeDismissed} ?disabled=${!dismissedCount}
                @change=${(e: Event) => { includeDismissed = (e.target as HTMLInputElement).checked; app.update(); }} />
              <span>Include dismissed captures <span class="text-neutral-600">(${dismissedCount}${dismissedCount ? ', with evidence images' : ''})</span></span>
            </label>
            <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => void exportBackup(false)}>${icon('share')} Export lists</button>
            <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => void exportBackup(true)}>${icon('share')} Export lists + scan records</button>
            <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => importRef.value?.click()}>${icon('upload')} Import backup</button>
            ${canImportOnDevice(policyContext()) ? html`<button type="button" class="btn-secondary" data-testid="settings-import-lists" @click=${() => app.navigate('/import')}>${icon('upload')} Import lists from CSV / CivicMAPS files</button>` : nothing}
            <p class="text-xs text-neutral-500">Import backup also takes a disability &amp; PX2 permits CSV (template in Import lists): its permits join the permit list.</p>
            <p class="text-xs text-neutral-500">All data stays on this device unless you export it. Backups containing scan records include evidence images, locations and number plates — handle as personal information.</p>
          </section>

          <p class="mt-6 text-center text-xs text-neutral-600">PlateWatch <span class="font-plate">v${__APP_VERSION__}</span></p>
        `)}`;
    },
  };
}
