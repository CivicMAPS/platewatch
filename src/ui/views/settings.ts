import { printerControls } from '../printerControls';
import { html, nothing } from 'lit-html';
import { PLATE_STATE_CODES } from '../../lib/plate';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { createBackup, readBackup, restoreParsed, restoreSummary } from '../../lib/backup';
import { manualPermitFlag, observedPermitKeys } from '../../lib/permitList';
import { countDismissed, enqueueAll, getLists, purgeScansOlderThan, putPermitFlags } from '../../lib/db';
import { BackendError, backendSettingsChanged, backendState, council, holdSync, homeCouncil, onBackendChange, registerDevice, releaseHeldRecords, resolveRefusedRecord, syncNow, testConnection } from '../../lib/backend';
import { clearDiagnostics, countDiagnostics, diagnosticsExport } from '../../lib/diagnostics';
import { auditExport, auditTrailEnabled } from '../../lib/audit';
import { saveFile } from '../../lib/files';
import { formatLatLng, geo, type GeoState } from '../../lib/geo';
import { hasPatrol, patrol } from '../../lib/patrol';
import { AUTO_REVIEW_THRESHOLDS, DEFAULT_AUTO_REVIEW_THRESHOLD } from '../../lib/reviewConfidence';
import { warmUpOcr } from '../../lib/ocr';
import { deviceTimeZone, formatStamp } from '../../lib/time';
import type { App, View } from '../app';
import type { PlateFlag } from '../../lib/types';
import { banner, header, icon, page, spinner, statusPill } from '../components';
import { logoPhotos } from '../logoPhotos';
import { offlineMaps } from '../offlineMaps';
import { LEAD_MAX_MIN, LEAD_MIN_MIN, leadMinutes } from '../../lib/segmentAlarm';
import { councilName } from '../../lib/listIndex';
import { councilChosen, councilCount } from '../../lib/councilFilter';
import { setScanPick } from '../../lib/scanTarget';
import { canPrint, choosePrinter, chosenPrinter, noticeWording, pairedPrinters, saveNoticeWording, type NoticeWording, type PairedPrinter } from '../../lib/printer';
import { NOTICE_LEAD_IN_DEFAULT, NOTICE_TERMS_PENDING } from '../../lib/zpl';
import { UPDATE_STEP_TEXT, applyStagedUpdate, checkForUpdates, installApk, InstallNotAllowed, onUpdateStatus, openInstallSettings, updateStatus } from '../../lib/appUpdate';
import { currentUpdatePolicy, describeUpdatePolicy, isAndroidApp, onManagedConfigChange, type UpdatePolicy } from '../../lib/updatePolicy';
import { alarmPermissions, openAlarmSettings } from '../../lib/segmentAlarmRuntime';
import { canImportOnDevice, canRemoveTagsOnDevice, isActiveList, policyContext } from '../../lib/listPolicy';
import { feedback } from '../../lib/feedback';
import { accountState, reload as reloadAccount, setCode26, signedInOfficer, signOffDuty, signOnCode2, signOutHere } from '../../lib/account';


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
    if (e.code === 'clock' || e.code === 'replayed' || e.code.startsWith('signature')) return e.message;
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
  const controls = printerControls(() => app.update());
  /** Said once under the menu after the council changes (owner 26/12/2026). */
  let councilNote = '';
  const chooseCouncil = async (council: string) => {
    await app.updateSettings({ council });
    councilChosen(council);
    setScanPick(null);
    const policy = policyContext();
    const n = council ? councilCount((await getLists()).filter((l) => isActiveList(l, policy)), council, homeCouncil()) : 0;
    if (app.settings.council !== council) return;
    councilNote = !council ? 'Follows GPS' : n ? `${n.toLocaleString('en-AU')} list${n === 1 ? '' : 's'}` : 'No lists on this handset';
    app.update();
  };
  let printer: PairedPrinter | undefined;
  let printers: PairedPrinter[] | null = null;
  let printerError = '';
  /** The notice wording of the device's council (owner 15/12/2026: a council setting). */
  let wordingCouncil = '';
  let wording: NoticeWording = {};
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
          app.toast(e.message, 'warn', { ms: 6000, to: '/settings/updates' });
          await openInstallSettings();
        } else app.toast((e as Error).message || 'The update could not be installed.', 'error', { to: '/settings/updates' });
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
      <p class="text-sm text-neutral-600" data-testid="update-builds">This device: build <span class="font-plate">${__APP_BUILD__.number ?? 'dev'}</span>${u.offeredBuild ? html` · server: build <span class="font-plate">${u.offeredBuild}</span>` : nothing}</p>
      ${u.webPending ? html`<div class="flex flex-wrap items-center justify-between gap-2" data-testid="web-pending">
          <p class="text-sm">Update downloaded. Restart to apply.</p>
          ${u.stagedId ? html`<button type="button" class="btn-primary min-h-11" data-testid="update-apply" @click=${async () => {
            try { await applyStagedUpdate(); } catch (e) { app.toast((e as Error).message, 'error'); }
          }}>Restart now</button>` : nothing}
        </div>` : nothing}
      ${u.busy
        ? html`<p class="flex items-center gap-2 text-sm" data-testid="update-busy" role="status">${spinner()} ${UPDATE_STEP_TEXT[u.busy.step]}${u.busy.percent !== undefined ? html` <span class="font-plate">${u.busy.percent}%</span>` : nothing}…</p>`
        : nothing}
      ${u.error && !u.busy ? html`<p class="text-sm text-alert-strong" data-testid="update-error">Last check failed · ${u.error}</p>` : nothing}
      ${u.skipped && !u.busy ? html`<p class="text-sm" data-testid="update-skipped">Not applied · ${u.skipped}</p>` : nothing}
      ${url
        ? html`<button type="button" class="btn-ghost" data-testid="update-check" ?disabled=${!!u.busy} @click=${() => void checkForUpdates(url)}>${u.busy ? 'Checking…' : 'Check for updates'}</button>`
        : html`<p class="text-xs text-neutral-600">Updates are checked once Connection is set up.</p>`}
      ${u.checkedAt && !u.busy && !u.error && !u.skipped && !u.apk && !u.webPending ? html`<p class="text-xs text-neutral-600" data-testid="update-current">Up to date.</p>` : nothing}`;
  };
  let unsubManaged: (() => void) | undefined;
  const maps = offlineMaps(app);
  const logos = logoPhotos(app);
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
      const { parseImportFile } = await import('../../lib/importer');
      const r = parseImportFile(await file.text(), file.name, now);
      if (r.kind !== 'permits-csv') throw new Error('Not a PlateWatch backup or a disability & PX2 permits CSV.');
      const permits = r.permits ?? [];
      const removed: PlateFlag[] = [];
      const kept = await putPermitFlags(permits.map((p) => manualPermitFlag(p, now)), {
        keepProtected: !canRemoveTagsOnDevice(policyContext()),
        observed: observedPermitKeys(permits), onRemoved: (f) => removed.push(f),
      });
      const added = permits.length - kept.length - removed.length;
      const skipped = r.issues.length ? ` ${r.issues.length} row(s) skipped (${r.issues[0]!.row ? `row ${r.issues[0]!.row}: ` : ''}${r.issues[0]!.message}).` : '';
      const unusedNote = r.unusedColumns?.length ? ` Columns not used: ${r.unusedColumns.join(', ')}.` : '';
      const protectedNote = kept.length ? ` Kept as tagged: ${kept.map((f) => f.plate).join(', ')}.` : '';
      const removedNote = removed.length ? ` Not re-added: ${removed.map((f) => f.plate).join(', ')}.` : '';
      app.toast(`${added} permit(s) imported.${protectedNote}${removedNote}${skipped}${unusedNote}`, added ? (skipped || protectedNote || removedNote || unusedNote ? 'warn' : 'success') : 'error', added ? { to: '/tags' } : {});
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
        return app.toast('Permit files import in CommandMAPS. Add one from Add list → Disability & PX2.', 'error');
      return importPermitsCsv(file);
    }
    let data;
    try { data = await readBackup(file); }
    catch (e) { return app.toast((e as Error).message, 'error'); }
    const merge = await app.confirm({
      title: 'Import backup',
      body: `File contains ${data.lists.length} lists, ${data.scans.length} scans and ${data.observations.length} timings. Merge adds or updates matching IDs. Replace clears existing lists and scans. Restored history and tags are local only. Verify the destination and reconcile before using Send everything. Lists and pending sign reports sync automatically.`,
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
      const r = await restoreParsed(data, merge);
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
    void reloadAccount();
    if (await runBackendTest())
      app.toast(backendState().device?.status === 'pending' ? 'Backend saved · awaiting approval.' : 'Backend connected.', 'success', { to: '/settings/connection' });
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
    void reloadAccount();
    app.toast('Disconnected · sync off.', 'success', { to: '/settings/connection' });
    app.update();
  };

  /** PlateWatch backend (docs/BACKEND.md): where the device syncs and how its I-N key stands. */
  const backendSection = () => {
    const s = app.settings;
    const b = backendState();
    const dev = b.device;
    return html`<section class="card grid gap-3" data-testid="backend">
      <p class="text-sm text-neutral-700">Syncs scans, timings, hot-list events and Code 1 to CommandMAPS.</p>
      <label class="block"><span class="field-label">Server URL</span>
        <input class="field font-plate" data-testid="backend-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://platewatch.example.org" .value=${draftUrl ?? s.backendUrl}
          @input=${(e: Event) => { draftUrl = (e.target as HTMLInputElement).value; backendTest = null; app.update(); }}
          @change=${(e: Event) => { draftUrl = (e.target as HTMLInputElement).value; app.update(); }} /></label>
      <label class="block"><span class="field-label">Access token or development device token</span>
        <input class="field font-plate" data-testid="backend-token" type="password" autocomplete="off" spellcheck="false" .value=${draftToken ?? s.backendToken}
          @input=${(e: Event) => { draftToken = (e.target as HTMLInputElement).value; backendTest = null; app.update(); }}
          @change=${(e: Event) => { draftToken = (e.target as HTMLInputElement).value; app.update(); }}
          @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void saveAndVerify(); } }} /></label>
      ${draftDirty() ? html`<p class="text-sm text-alert-strong" data-testid="backend-unsaved">Not saved yet.</p>` : nothing}
      <button type="button" class="btn-primary" data-testid="backend-save" ?disabled=${busy || (!draft().url && !draft().token)} @click=${() => void saveAndVerify()}>${icon('check')} ${busy ? 'Checking…' : 'Save and verify'}</button>
      ${b.configured ? html`<button type="button" class="btn-ghost" data-testid="backend-disconnect" ?disabled=${busy} @click=${() => void disconnect()}>Disconnect from this backend</button>` : nothing}
      ${b.configured
        ? html`<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt class="text-neutral-600">Device key</dt><dd>${dev ? html`<span class="font-plate">${dev.keyId}</span> ${dev.status === 'approved' ? statusPill('permit_valid', 'Approved') : dev.status === 'revoked' ? statusPill('not_valid', 'Revoked') : statusPill('timing', 'Awaiting approval')}` : '—'}</dd>
            <dt class="text-neutral-600">Waiting to send</dt><dd class="font-plate" data-testid="backend-pending">${b.pending}</dd>
            ${b.refused?.length ? html`<dt class="text-neutral-600">Refused by the server</dt><dd class="font-plate text-alert-strong" data-testid="backend-refused">${b.refused.length}</dd>` : nothing}
            ${b.elsewhere ? html`<dt class="text-neutral-600" title="Queued for another server, or from before 1.6.7 with no server connected: sent there, or with Send every record">Held for another server</dt><dd class="font-plate" data-testid="backend-elsewhere">${b.elsewhere}</dd>` : nothing}
            ${b.notices ? html`<dt class="text-neutral-600" title="Issued, voided, amended or served on another server: sent only to that server when it is connected again">Notice records for another server</dt><dd class="font-plate" data-testid="backend-notices">${b.notices}</dd>` : nothing}
            <dt class="text-neutral-600">Last contact</dt><dd data-testid="backend-last-contact">${b.syncing ? 'syncing…' : b.lastSyncAt ? html`<span class="font-plate">${formatStamp(b.lastSyncAt)}</span>` : 'never'}</dd>
            <dt class="text-neutral-600">All delivered</dt><dd data-testid="backend-last-delivered">${b.lastDeliveredAt ? html`<span class="font-plate">${formatStamp(b.lastDeliveredAt)}</span>` : 'not yet'}</dd>
          </dl>
          ${b.elsewhere ? html`<div class="rounded-md border border-neutral-300 p-2 text-sm" data-testid="backend-held">
            <p>${b.elsewhere} record(s) are held for another server, or from before 1.6.7 with no server known. They are not sent here unless you choose.</p>
            <div class="mt-2 grid grid-cols-2 gap-2">
              <button type="button" class="btn-secondary" data-testid="backend-held-here" @click=${async () => { const destination = app.settings.backendUrl;
                if (!await app.confirm({ title: 'Send held records here?', body: `Confirm that these ${b.elsewhere} record(s) belong to ${destination}.`, confirmLabel: 'Send here' }) || destination !== app.settings.backendUrl) return;
                app.toast(`${await releaseHeldRecords('here')} record(s) queued.`, 'info', { to: '/settings/connection' }); }}>Send them here</button>
              <button type="button" class="btn-ghost" data-testid="backend-held-discard" @click=${async () => {
                if (!await app.confirm({ title: 'Stop holding these records?', body: `The ${b.elsewhere} record(s) stay on this device but are no longer queued for any server.`, confirmLabel: 'Stop holding' })) return;
                app.toast(`${await releaseHeldRecords('discard')} record(s) no longer queued.`, 'info', { to: '/settings/connection' }); }}>Stop holding</button>
            </div>
          </div>` : nothing}
          ${b.refused?.length ? html`<details class="rounded-md border border-neutral-300 p-2 text-sm" data-testid="backend-refused-list">
            <summary class="cursor-pointer font-medium">Refused by the server (${b.refused.length})</summary>
            <p class="mt-1 text-xs text-neutral-600">Kept on this device and not sent again by themselves. Check each with the server: send it again once corrected, or dismiss it (it stays on this device, off the queue).</p>
            <ul class="mt-1 divide-y divide-neutral-200">${b.refused.slice(0, 50).map((r) => html`<li class="flex flex-wrap items-center gap-2 py-1" data-testid="backend-refused-row">
              <span class="min-w-0 flex-1"><span class="font-plate">${r.kind} ${r.id}</span> · ${r.error}${r.superseded ? ' (nothing to send: settled by the server)' : ''}${r.attempts > 1 ? ` · ${r.attempts} attempts` : ''}</span>
              <button type="button" class="btn-ghost min-h-11 px-2" data-testid="backend-refused-retry" @click=${() => void resolveRefusedRecord(r.key, 'retry')}>Send again</button>
              <button type="button" class="btn-ghost min-h-11 px-2" data-testid="backend-refused-dismiss" @click=${async () => { if (await app.confirm({ title: 'Dismiss refused record?', body: `${r.kind} ${r.id} stays on this device but is no longer queued for the server.`, confirmLabel: 'Dismiss' })) await resolveRefusedRecord(r.key, 'dismiss'); }}>Dismiss</button>
            </li>`)}</ul>
            ${b.refused.length > 50 ? html`<p class="mt-1 text-xs text-neutral-600">and ${b.refused.length - 50} more.</p>` : nothing}
          </details>` : nothing}
          ${dev && dev.status !== 'approved' ? banner('pending', 'Awaiting approval', 'A supervisor approves this device in the console (Devices).') : nothing}
          ${b.lastError ? banner('alert', 'Last sync failed', b.lastError, 'backend-error') : nothing}
          ${!s.officerNumber ? banner('alert', 'Officer number required', 'Set it in Officer & patrol.') : nothing}`
        : nothing}
      ${backendTest ? banner(backendTest.tone, backendTest.tone === 'active' ? 'Connection OK' : backendTest.tone === 'pending' ? 'Connected · awaiting approval' : 'Connection failed', backendTest.text, 'backend-test-result') : nothing}
      <div class="grid grid-cols-2 gap-2">
        <button type="button" class="btn-secondary" data-testid="backend-test" ?disabled=${busy || !b.configured || draftDirty()} @click=${() => void runBackendTest()}>${icon('refresh')} Test connection</button>
        <button type="button" class="btn-secondary" data-testid="backend-sync" ?disabled=${b.syncing || !b.configured} @click=${() => void syncNow()}>${icon('share')} Sync now</button>
      </div>
      <label class="flex items-center justify-between gap-3">
        <span class="font-medium">Council plate history (all officers)</span>
        <input type="checkbox" class="h-6 w-6 accent-primary" data-testid="shared-history" .checked=${s.sharedHistory} @change=${(e: Event) => void app.updateSettings({ sharedHistory: (e.target as HTMLInputElement).checked })} />
      </label>
      <button type="button" class="btn-ghost" ?disabled=${!b.configured} @click=${async () => { const destination = app.settings.backendUrl;
        if (!await app.confirm({ title: 'Send all records?', body: `Confirm that this device and any restored records belong to ${destination}. Check for newer server edits before sending.`, confirmLabel: 'Send all' }) || destination !== app.settings.backendUrl) return;
        const n = await enqueueAll(); app.toast(`${n} record(s) queued.`, 'info', { to: '/settings/connection' }); void syncNow(); }}>Send every record on this device</button>
    </section>`;
  };


  /* ───────────────────── Settings index: one line per page ───────────────────── */

  function summary(id: SettingsPageId): string {
    const s = app.settings;
    const b = backendState();
    switch (id) {
      case 'display': return s.theme === 'dark' ? 'Low light' : 'Light';
      case 'alarm': return s.alarmHeadsUp === false ? 'Return only' : `Heads-up ${leadMinutes(s.alarmLeadMinutes)} min before`;
      case 'updates': {
        const u = updateStatus();
        return u.busy ? 'Checking…' : u.apk ? `${u.apk.version} ready to install` : u.webPending ? 'Update downloaded · restart to apply' : u.error ? 'Last check failed' : `v${__APP_VERSION__}`;
      }
      case 'patrol': return [s.officerNumber || 'No officer number', s.defaultState, s.council ? councilName(s.council) : 'Council automatic'].join(' · ');
      case 'alerts': return `Sound ${s.sound ? `${s.alertVolume}%` : 'off'} · vibration ${s.vibrate ? 'on' : 'off'}`;
      case 'printer': return printer ? printer.name : 'None chosen';
      case 'wording': return wording.leadIn || wording.terms ? 'Council wording' : 'Default wording';
      case 'device': return deviceNeedsAttention() ? 'Needs attention' : 'All permissions OK';
      case 'connection': return !b.configured ? 'Not connected' : b.device?.status === 'approved' ? `Approved${b.refused?.length ? ` · ${b.refused.length} refused` : b.lastSyncAt ? ` · contact ${formatStamp(b.lastSyncAt)}` : ''}` : 'Awaiting approval';
      case 'data': return s.retentionDays ? `Keep scans ${s.retentionDays} days` : 'Keep all scans';
      case 'diagnostics': return s.diagnostics ? `On · ${diagCount || "no"} event${diagCount === 1 ? "" : "s"}` : 'Off';
      case 'maps': return 'Patrol zone map packs';
    }
  }

  function deviceNeedsAttention(): boolean {
    const a = androidPermissions;
    if (a) return !a.camera || !a.location || !a.preciseLocation || a.notifications === false || a.unusedAppRestrictions === 'on' || a.alarmsBlockedByDnd === true || (!!alarmPerms && (!alarmPerms.exact || !alarmPerms.fullScreen));
    return cameraPerm === 'denied' || geoPerm === 'denied' || !window.isSecureContext;
  }

  /* D52 (design 3): Code 2, Code 26 and Sign off, first in Settings once signed in. */
  let code26Draft: string | null = null;
  let dutyBusy = false;
  const dutyAct = async (fn: () => Promise<unknown>) => {
    if (dutyBusy) return;
    dutyBusy = true;
    app.update();
    try {
      await fn();
    } catch (e) {
      app.toast(e instanceof BackendError && e.status === 0 ? 'No connection. Try again when connected.' : (e as Error).message, 'warn');
    } finally {
      dutyBusy = false;
      app.update();
    }
  };
  function dutySection() {
    const a = accountState();
    if (a.phase !== 'ready') return nothing;
    const d = a.duty;
    const on = d?.status === 'on' && !!d.session;
    const c26 = on && d!.code === 'code26';
    const t = (at: number) => new Date(at).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });
    const signOff = async () => {
      if (!await app.confirm({ title: 'Sign off?', body: 'Ends your duty and location sharing. You sign in again at the start of your next shift.', confirmLabel: 'Sign off', danger: true })) return;
      await dutyAct(signOffDuty);
    };
    return html`<h2 class="mb-2 px-1 text-xs font-bold tracking-wide text-neutral-600 uppercase">Duty</h2>
      <ul class="card mb-6 divide-y divide-neutral-200 p-0" data-testid="settings-duty">
        <li class="flex min-h-14 items-center gap-3 px-4 py-2">
          <span class="min-w-0 flex-1"><span class="block font-semibold">Code 2</span>
            <span class="block text-sm text-neutral-600" data-testid="duty-code2-state">${on ? `On · signed on ${t(d!.session!.signedOnAt)}` : 'Off duty'}</span></span>
          <input type="checkbox" class="h-6 w-6 accent-primary" aria-label="Code 2" data-testid="duty-code2" .checked=${on} ?disabled=${dutyBusy}
            @change=${(e: Event) => { const box = e.target as HTMLInputElement; if (box.checked) void dutyAct(() => signOnCode2('')); else { box.checked = true; void signOff(); } }} />
        </li>
        ${on ? html`<li class="grid gap-2 px-4 py-2">
          <div class="flex min-h-10 items-center gap-3">
            <span class="min-w-0 flex-1"><span class="block font-semibold">Code 26</span>
              <span class="block text-sm text-neutral-600" data-testid="duty-code26-state">${c26 ? ['On', `unavailable since ${t(d!.session!.availabilitySince)}`, d!.session!.availabilityNote].filter(Boolean).join(' · ') : 'Off · available'}</span></span>
            <input type="checkbox" class="h-6 w-6 accent-primary" aria-label="Code 26" data-testid="duty-code26" .checked=${c26 || code26Draft !== null} ?disabled=${dutyBusy}
              @change=${(e: Event) => {
                if ((e.target as HTMLInputElement).checked) { code26Draft = ''; app.update(); }
                else if (code26Draft !== null) { code26Draft = null; app.update(); }
                else void dutyAct(() => setCode26(false));
              }} />
          </div>
          ${code26Draft !== null && !c26 ? html`<div class="flex gap-2">
            <input class="field min-w-0 flex-1" maxlength="200" placeholder="Reason (optional)" data-testid="duty-code26-note" .value=${code26Draft}
              @input=${(e: Event) => (code26Draft = (e.target as HTMLInputElement).value)} />
            <button type="button" class="btn-primary shrink-0" data-testid="duty-code26-start" ?disabled=${dutyBusy}
              @click=${() => void dutyAct(async () => { await setCode26(true, code26Draft ?? ''); code26Draft = null; })}>Start</button>
          </div>` : nothing}
        </li>
        <li class="flex min-h-14 items-center gap-3 px-4 py-2">
          <span class="min-w-0 flex-1"><span class="block font-semibold">Sign off</span><span class="block text-sm text-neutral-600">Ends duty and location sharing</span></span>
          <button type="button" class="btn-secondary shrink-0" data-testid="duty-sign-off" ?disabled=${dutyBusy} @click=${() => void signOff()}>Sign off…</button>
        </li>` : html`<li class="flex min-h-14 items-center gap-3 px-4 py-2">
          <span class="min-w-0 flex-1"><span class="block font-semibold">Sign out</span><span class="block text-sm text-neutral-600">Officer ${a.session?.account.badgeNumber ?? ''} · this handset</span></span>
          <button type="button" class="btn-secondary shrink-0" data-testid="duty-sign-out" ?disabled=${dutyBusy} @click=${() => void dutyAct(signOutHere)}>Sign out</button>
        </li>`}
      </ul>`;
  }

  function renderIndex() {
    const row = (d: (typeof SETTINGS_PAGES)[number]) => html`<li>
      <button type="button" class="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left" data-testid="settings-link" data-page=${d.id} @click=${() => app.navigate(`/settings/${d.id}`)}>
        <span class="min-w-0 flex-1"><span class="block font-semibold">${d.title}</span>
          <span class="block truncate text-sm ${d.id === 'device' && deviceNeedsAttention() ? 'font-semibold text-alert-strong' : 'text-neutral-600'}" data-testid="settings-summary">${summary(d.id)}</span></span>
        <span class="text-neutral-500">${icon('chevron')}</span>
      </button>
    </li>`;
    const group = (admin: boolean) => html`<ul class="card divide-y divide-neutral-200 p-0">${SETTINGS_PAGES.filter((d) => d.admin === admin).map(row)}</ul>`;
    return html`${header({ title: 'Settings', back: () => app.back() })}
      ${page(html`
        ${dutySection()}
        <div data-testid="settings-officer">${group(false)}</div>
        <h2 class="mt-6 mb-2 flex items-center justify-between px-1 text-xs font-bold tracking-wide text-neutral-600 uppercase">
          Administration (DTS)<span class="flex items-center gap-1 normal-case" data-testid="admin-lock">${icon('unlock', 'h-4 w-4')} Unlocked</span></h2>
        <div data-testid="settings-admin">${group(true)}</div>
        <p class="mt-6 text-center text-xs text-neutral-600">PlateWatch <span class="font-plate">v${__APP_VERSION__}</span></p>
      `)}`;
  }

  /* ───────────────────────────── Pages ───────────────────────────── */

  const toggle = (label: string, on: boolean, change: (v: boolean) => void, testId?: string) => html`<label class="flex min-h-11 items-center justify-between gap-3">
    <span class="font-medium">${label}</span>
    <input type="checkbox" class="h-6 w-6 accent-primary" data-testid=${testId ?? nothing} .checked=${on} @change=${(e: Event) => change((e.target as HTMLInputElement).checked)} />
  </label>`;

  const pages: Record<SettingsPageId, (s: typeof app.settings) => unknown> = {
    display: (s) => html`<section class="card grid gap-3">
      <div class="grid grid-cols-2 gap-2" role="group" aria-label="Theme">
        <button type="button" class="chip-button justify-center" aria-pressed=${s.theme !== 'dark'} data-testid="theme-light" @click=${() => void app.updateSettings({ theme: 'light' })}>Light</button>
        <button type="button" class="chip-button justify-center" aria-pressed=${s.theme === 'dark'} data-testid="theme-dark" @click=${() => void app.updateSettings({ theme: 'dark' })}>Low light</button>
      </div>
      <p class="text-sm text-neutral-600">Low light is for night patrols.</p>
    </section>`,

    alarm: (s) => html`<section class="card grid gap-3">
      <p class="text-sm text-neutral-600">One return alarm per street side, at the last mark-up's expiry. It sounds once.${isAndroidApp() ? '' : ' Keep the browser open to hear it.'}</p>
      <label class="flex items-center justify-between gap-3">
        <span class="field-label">Silent heads-up</span>
        <input type="checkbox" class="h-6 w-6" data-testid="alarm-heads-up" .checked=${s.alarmHeadsUp !== false}
          @change=${(e: Event) => void app.updateSettings({ alarmHeadsUp: (e.target as HTMLInputElement).checked })} />
      </label>
      <label class="block">
        <span class="field-label">Heads-up before the return</span>
        <select class="field" data-testid="alarm-lead" .value=${String(leadMinutes(s.alarmLeadMinutes))}
          @change=${(e: Event) => void app.updateSettings({ alarmLeadMinutes: leadMinutes(Number((e.target as HTMLSelectElement).value)) })}>
          ${Array.from({ length: (LEAD_MAX_MIN - LEAD_MIN_MIN) / 5 + 1 }, (_, i) => LEAD_MIN_MIN + i * 5).map((m) => html`<option value=${String(m)} ?selected=${m === leadMinutes(s.alarmLeadMinutes)}>${m} min</option>`)}
        </select>
      </label>
    </section>`,

    updates: () => html`<section class="card grid gap-2" data-testid="app-updates">
      ${isAndroidApp() ? appUpdates() : html`<p class="text-sm">Updates itself each time it opens online.</p>`}
    </section>`,

    patrol: (s) => html`<section class="card grid gap-4" data-testid="officer">
      <label class="block"><span class="field-label">Officer number</span>
        <input class="field font-plate" data-testid="officer-number" inputmode="numeric" maxlength="12" autocomplete="off" .value=${signedInOfficer() ?? s.officerNumber}
          ?readonly=${!!signedInOfficer()} title=${signedInOfficer() ? 'From your sign-in' : nothing}
          @change=${async (e: Event) => {
            await app.updateSettings({ officerNumber: (e.target as HTMLInputElement).value.trim() });
            void syncNow();
          }} /></label>
      <label class="block">
        <span class="field-label">Council in use</span>
        <select class="field" data-testid="council" .value=${s.council}
          @change=${(e: Event) => void chooseCouncil((e.target as HTMLSelectElement).value)}>
          <option value="" ?selected=${!s.council}>Automatic (GPS)</option>
          ${['com', 'copp'].map((c) => html`<option value=${c} ?selected=${c === s.council}>${councilName(c)}</option>`)}
        </select>
        <span class="text-sm font-semibold" role="status" data-testid="council-note">${councilNote}</span>
      </label>
      <label class="block">
        <span class="field-label">Default state of registration</span>
        <select class="field" data-testid="default-state" .value=${s.defaultState}
          @change=${(e: Event) => void app.updateSettings({ defaultState: (e.target as HTMLSelectElement).value })}>
          ${PLATE_STATE_CODES.map((c) => html`<option value=${c} ?selected=${c === s.defaultState}>${c}</option>`)}
        </select>
      </label>
      ${toggle('Require GPS fix to check', s.requireLocation, (v) => void app.updateSettings({ requireLocation: v }))}
      <label class="block">
        <span class="field-label">Skip review for confident reads</span>
        <select class="field" data-testid="auto-review-threshold" .value=${String(s.autoReviewThreshold)}
          @change=${(e: Event) => void app.updateSettings({ autoReviewThreshold: Number((e.target as HTMLSelectElement).value) })}>
          ${AUTO_REVIEW_THRESHOLDS.map((t) => html`<option value=${String(t)} ?selected=${t === s.autoReviewThreshold}>${t === 0 ? 'Off — review every plate' : `${t}% or more${t === DEFAULT_AUTO_REVIEW_THRESHOLD ? ' (recommended)' : ''}`}</option>`)}
        </select>
      </label>
      <label class="block">
        <span class="field-label">Warn when GPS accuracy is worse than (m)</span>
        <input type="number" class="field" min="3" max="500" inputmode="numeric" .value=${String(s.accuracyWarnMetres)}
          @change=${(e: Event) => void app.updateSettings({ accuracyWarnMetres: Math.max(3, Math.min(500, Math.round(Number((e.target as HTMLInputElement).value) || 25))) })} />
      </label>
    </section>`,

    alerts: (s) => html`<section class="card grid gap-2">
      ${toggle('Sound alerts', s.sound, (v) => void app.updateSettings({ sound: v }), 'alert-sound')}
      <label class="block ${s.sound ? '' : 'opacity-50'}">
        <span class="field-label flex justify-between">Volume <span class="font-plate" data-testid="alert-volume-value">${s.alertVolume}%</span></span>
        <input type="range" class="w-full accent-primary" min="0" max="100" step="10" data-testid="alert-volume" ?disabled=${!s.sound} .value=${String(s.alertVolume)}
          @change=${(e: Event) => {
            const alertVolume = Math.max(0, Math.min(100, Math.round(Number((e.target as HTMLInputElement).value))));
            void app.updateSettings({ alertVolume }).then(() => feedback('warn', { ...s, alertVolume }));
          }} />
      </label>
      ${toggle('Vibration alerts', s.vibrate, (v) => void app.updateSettings({ vibrate: v }), 'alert-vibrate')}
      <p class="text-sm text-neutral-600">Alerts and alarms use this volume, not the phone's, and sound on silent and in Do Not Disturb when it allows alarms.</p>
    </section>`,

    printer: () => html`<section class="card grid gap-3" data-testid="printer">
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
          ${printers && !printers.length ? html`<p class="text-xs text-neutral-700">No paired printers. Pair a Zebra ZQ in Android Bluetooth settings.</p>` : nothing}
          ${printers?.length
            ? html`<ul class="grid gap-2" data-testid="printer-list">${printers.map(
                (p) => html`<li><button type="button" class="chip-button w-full justify-start" ?disabled=${controls.busy()} aria-pressed=${printer?.address === p.address} @click=${async () => {
                  await choosePrinter(p);
                  printer = p;
                  await controls.load(p);
                  app.update();
                }}>${p.name} <span class="ml-2 font-plate text-xs text-neutral-600">${p.address}</span></button></li>`,
              )}</ul>`
            : nothing}
          ${printer ? controls.view(printer) : nothing}
          ${printer ? html`<button type="button" class="btn-ghost" data-testid="printer-forget" ?disabled=${controls.busy()} @click=${async () => { await choosePrinter(null); printer = undefined; app.update(); }}>Forget printer</button>` : nothing}
          ${printerError ? banner('alert', 'Printers not listed', printerError) : nothing}`
        : html`<p class="text-xs text-neutral-600">Printing needs the Android app.</p>`}
    </section>`,

    device: () => html`<section class="card">
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt class="text-neutral-600">Camera</dt><dd>${permChip(androidPermissions ? androidPermissions.camera ? 'granted' : 'denied' : cameraPerm)}</dd>
        <dt class="text-neutral-600">Location</dt><dd>${androidPermissions?.location && !androidPermissions.preciseLocation ? statusPill('verify', 'Approximate only') : permChip(androidPermissions ? androidPermissions.location ? 'granted' : 'denied' : geoPerm)}</dd>
        ${androidPermissions?.notifications !== undefined
          ? html`<dt class="text-neutral-600">Notifications</dt><dd data-testid="perm-notifications">${androidPermissions.notifications ? statusPill('permit_valid', 'On') : statusPill('not_valid', 'Off')}</dd>`
          : nothing}
        ${androidPermissions?.unusedAppRestrictions && androidPermissions.unusedAppRestrictions !== 'unavailable'
          ? html`<dt class="text-neutral-600">Manage app if unused</dt><dd data-testid="perm-unused">${androidPermissions.unusedAppRestrictions === 'off' ? statusPill('permit_valid', 'Off') : statusPill('verify', 'On · turn off')}</dd>`
          : nothing}
        ${androidPermissions?.alarmsBlockedByDnd !== undefined
          ? html`<dt class="text-neutral-600">Do Not Disturb</dt><dd data-testid="perm-dnd">${androidPermissions.alarmsBlockedByDnd
              ? html`<button type="button" class="underline" @click=${() => void patrol.openDndSettings()}>${statusPill('verify', 'Blocks alarms · allow alarms')}</button>`
              : statusPill('permit_valid', 'Alarms allowed')}</dd>`
          : nothing}
        ${alarmPerms
          ? html`<dt class="text-neutral-600">Exact alarms</dt><dd data-testid="perm-exact-alarm">${alarmPerms.exact ? statusPill('permit_valid', 'On') : html`<button type="button" class="underline" @click=${() => void openAlarmSettings('exact')}>${statusPill('verify', 'Off · turn on')}</button>`}</dd>
            <dt class="text-neutral-600">Full-screen alarm</dt><dd data-testid="perm-full-screen">${alarmPerms.fullScreen ? statusPill('permit_valid', 'On') : html`<button type="button" class="underline" @click=${() => void openAlarmSettings('fullScreen')}>${statusPill('verify', 'Off · turn on')}</button>`}</dd>`
          : nothing}
        <dt class="text-neutral-600">Device time</dt><dd class="font-plate">${formatStamp(Date.now())}</dd>
        <dt class="text-neutral-600">Time zone</dt><dd>${deviceTimeZone()}</dd>
        <dt class="text-neutral-600">Secure context</dt><dd>${window.isSecureContext ? 'Yes' : html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} No · needs HTTPS</span>`}</dd>
        ${storage
          ? html`<dt class="text-neutral-600">Storage</dt><dd>${mb(storage.usage)} of ${mb(storage.quota)} · ${storage.persisted ? 'persistent' : html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} not persistent</span>`}</dd>`
          : nothing}
      </dl>
      <div class="mt-3 grid grid-cols-2 gap-3">
        <button type="button" class="btn-secondary" @click=${testGps}>${icon('pin')} ${geoTesting ? 'Stop GPS test' : 'Test GPS'}</button>
        <button type="button" class="btn-secondary" @click=${testOcr} ?disabled=${ocrState === 'loading'}>
          ${ocrState === 'loading' ? spinner() : icon('text')} ${ocrState === 'ready' ? 'OCR ready' : ocrState === 'error' ? 'OCR failed · retry' : 'Load OCR'}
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
    </section>`,

    connection: () => backendSection(),

    data: (s) => html`<section class="card grid gap-3">
      <label class="block">
        <span class="field-label">Delete scan records after (days, 0 = keep)</span>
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
        <span>Include dismissed captures <span class="text-neutral-600">(${dismissedCount})</span></span>
      </label>
      <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => void exportBackup(false)}>${icon('share')} Export lists</button>
      <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => void exportBackup(true)}>${icon('share')} Export lists + scan records</button>
      <button type="button" class="btn-secondary" ?disabled=${busy} @click=${() => importRef.value?.click()}>${icon('upload')} Import backup or permits CSV</button>
      ${canImportOnDevice(policyContext()) ? html`<button type="button" class="btn-secondary" data-testid="settings-import-lists" @click=${() => app.navigate('/import')}>${icon('upload')} Import lists from files</button>` : nothing}
      <p class="text-xs text-neutral-600">Backups with scan records hold plates, locations and images: personal information.</p>
    </section>
    ${hasPatrol() ? logos.render() : nothing}`,

    diagnostics: (s) => html`<section class="card grid gap-3" data-testid="diagnostics">
      ${toggle('Record diagnostics', s.diagnostics, (v) => void app.updateSettings({ diagnostics: v }))}
      <p class="text-sm text-neutral-600">${diagCount} event(s) on this device. Shown as DIAG on the camera.</p>
      ${hasPatrol() ? html`${toggle('Read make from logo (test)', s.logoReader, (v) => void app.updateSettings({ logoReader: v }), 'logo-reader')}
        ${s.logoReader ? html`<p class="text-xs text-neutral-600">Taught partly with the Vehicle Make Image Dataset by N. Boonsirisumpun and O. Surinta (CC BY 4.0).</p>` : nothing}` : nothing}
      <button type="button" class="btn-secondary" ?disabled=${busy || !diagCount} @click=${() => void exportDiagnostics()}>${icon('share')} Export diagnostics</button>
      <button type="button" class="btn-secondary" ?disabled=${!diagCount} @click=${() => void clearDiag()}>${icon('trash')} Clear diagnostics</button>
      ${auditTrailEnabled()
        ? html`<button type="button" class="btn-secondary" data-testid="export-audit" ?disabled=${busy} @click=${() => void exportAudit()}>${icon('share')} Export audit trail</button>`
        : nothing}
    </section>`,

    maps: () => maps.render(),

    wording: () => {
      const area = (label: string, key: keyof NoticeWording, fallback: string) => html`<label class="block">
        <span class="field-label">${label}</span>
        <textarea class="field min-h-24" data-testid=${`wording-${key}`} placeholder=${fallback} .value=${wording[key] ?? ''}
          @input=${(e: Event) => (wording = { ...wording, [key]: (e.target as HTMLTextAreaElement).value })}></textarea>
      </label>`;
      return html`<section class="card grid gap-3" data-testid="notice-wording">
        <p class="text-sm">Council: <strong>${councilName(wordingCouncil)}</strong></p>
        ${area('Lead-in', 'leadIn', NOTICE_LEAD_IN_DEFAULT)}
        ${area('Payment, review and court', 'terms', NOTICE_TERMS_PENDING)}
        <p class="text-xs text-neutral-600">Blank prints the default.</p>
        <button type="button" class="btn-primary" data-testid="wording-save" @click=${async () => {
          await saveNoticeWording(wordingCouncil, wording);
          wording = await noticeWording(wordingCouncil);
          app.toast('Notice wording saved.', 'success');
          app.update();
        }}>Save</button>
      </section>`;
    },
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
      if (printer && canPrint()) await controls.load(printer);
      wordingCouncil = await council();
      wording = await noticeWording(wordingCouncil);
      updatePolicy = await currentUpdatePolicy();
      unsubManaged = await onManagedConfigChange(async () => {
        updatePolicy = await currentUpdatePolicy();
        app.update();
      });
      unsubUpdates = onUpdateStatus(() => app.update());
      app.update();
    },
    unmount() {
      logos.close();
      unsubBackend?.();
      unsubManaged?.();
      unsubUpdates?.();
      unsubGeo?.();
      if (geoTesting) geo.stop();
    },
    render() {
      const s = app.settings;
      const pageDef = SETTINGS_PAGES.find((d) => d.id === _p.page);
      if (!pageDef) return renderIndex();
      return html`${header({ title: pageDef.title, back: () => app.back() })}
        ${page(html`
          <input ${ref(importRef)} type="file" accept="application/json,.json,text/csv,.csv" class="hidden" data-testid="backup-file"
            @change=${(e: Event) => {
              const input = e.target as HTMLInputElement;
              const f = input.files?.[0];
              input.value = '';
              if (f) void importBackup(f);
            }} />
          ${pageDef.admin ? html`<p class="mb-3 flex items-center gap-2 text-sm text-neutral-600" data-testid="admin-note">${icon('unlock', 'h-4 w-4')} Administration (DTS) · unlocked</p>` : nothing}
          ${pages[pageDef.id](s)}
        `)}`;
    },
  };
}

/**
 * Owner 11/12/2026: Settings is a short list of pages. Officers change only the display, their alarm
 * lead time and app updates; everything with an operational effect sits under Administration (DTS),
 * to go behind a DTS admin password (unlocked for now) and, in time, into EnforcementMAPS' settings.
 */
type SettingsPageId = 'display' | 'alarm' | 'updates' | 'patrol' | 'alerts' | 'printer' | 'wording' | 'device' | 'connection' | 'data' | 'diagnostics' | 'maps';
const SETTINGS_PAGES: readonly { id: SettingsPageId; title: string; admin: boolean }[] = [
  { id: 'display', title: 'Display', admin: false },
  { id: 'alarm', title: 'Return alarm', admin: false },
  { id: 'updates', title: 'App updates', admin: false },
  // Owner 12/12/2026 (1.6.0): officers set their own alert sound, volume and vibration.
  { id: 'alerts', title: 'Alert sound & vibration', admin: false },
  { id: 'patrol', title: 'Officer & patrol', admin: true },
  { id: 'printer', title: 'Printer', admin: true },
  // Owner 15/12/2026: the notice's lead-in and payment, review and court wording are council settings.
  { id: 'wording', title: 'Notice wording', admin: true },
  { id: 'device', title: 'Device', admin: true },
  { id: 'connection', title: 'Connection', admin: true },
  { id: 'data', title: 'Data & backup', admin: true },
  { id: 'diagnostics', title: 'Diagnostics & audit', admin: true },
  { id: 'maps', title: 'Offline maps', admin: true },
];
