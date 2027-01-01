import './styles.css';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import { purgeScansOlderThan, setOutboxHook } from './lib/db';
import { bindLegacyQueue, installBackend, isConfigured as backendConfigured, onListsArrived, paymentSessions, requestSync, setInfringementWizard, setServiceFlow, startSyncLoop } from './lib/backend';
import { openServiceSheet } from './ui/serviceSheet';
import { retryUncheckedLookups } from './lib/paymentRetry';
import { loadOffenceTable } from './lib/offenceTable';
import { officerNumber } from './lib/host';
import { openInfringementWizard } from './ui/infringementWizard';
import { startSafety, useSafetySettings } from './lib/safety';
import { installHardwareSos } from './lib/hardwareSos';
import { setStatusIcons } from './lib/statusBar';
import { setAlarmOutput } from './lib/feedback';
import { hasPatrol, patrol } from './lib/patrol';
import { mountSafetyOverlay } from './ui/safetyOverlay';
import { warmUpOcr } from './lib/ocr';
import { installTimingSweep } from './lib/timingLife';
import { installBackgroundSamples } from './lib/backgroundSample';
import { alarmsChanged, installSegmentAlarms } from './lib/segmentAlarmRuntime';
import { checkChosenPrinter } from './lib/printer';
import { mountSegmentAlarmOverlay } from './ui/segmentAlarmOverlay';
import { installUpdateChecks, markAppReady } from './lib/appUpdate';
import { App } from './ui/app';
import { installBackButton, installSwipes } from './ui/backStep';
import { installAccount } from './lib/account';
import { dutyChipButton, mountSignInGate } from './ui/signInGate';
import { setHeaderChip } from './ui/components';
import { chooseListView } from './ui/views/chooseList';
import { listsView, newListTypeView } from './ui/views/lists';
import { overviewView } from './ui/views/overview';
import { dismissedView } from './ui/views/dismissed';
import { lazyView } from './ui/lazyView';
import { listDetailView } from './ui/views/listDetail';
import { listFormView } from './ui/views/listForm';
import { recordView } from './ui/views/record';
import { patrolRunning, scanView } from './ui/views/scan';
import { settingsView } from './ui/views/settings';
import { textReaderView } from './ui/views/textReader';
import { tagsView } from './ui/views/tags';
import { hotLogView } from './ui/views/hotLog';
import { alertsView, dayView, historyView, plateView } from './ui/views/history';
import { issuedListView, issuedPackageView } from './ui/views/issued';
import { mapView } from './ui/views/map';
import { notices } from './ui/notices';
import { missingListView, reportRestrictionsView } from './ui/views/reportRestrictions';
import { temporaryListsView } from './ui/views/temporaryLists';

// A live web update that does not get this far is rolled back to the previous bundle.
void markAppReady();
// The phone's clock and icons, white on the navy bar (owner 01/01/2027); the safety overlay keeps them right after this.
setStatusIcons('white');

const root = document.getElementById('app');
if (!root) throw new Error('#app root missing');

const app = new App(root)
  .route('/', overviewView)
  .route('/lists', listsView)
  .route('/choose', chooseListView)
  .route('/new', newListTypeView)
  .route('/new/:type', listFormView)
  .route('/list/:id', listDetailView)
  .route('/list/:id/edit', listFormView)
  .route('/list/:id/report', reportRestrictionsView)
  .route('/report-list', missingListView)
  .route('/scan/:id', scanView)
  .route('/record/:id', recordView)
  .route('/text', textReaderView)
  .route('/dismissed', dismissedView)
  .route('/temporary', temporaryListsView)
  .route('/tags', tagsView)
  .route('/hotlog/:entryId', hotLogView)
  .route('/alerts', alertsView)
  .route('/map', mapView)
  .route('/issued', issuedListView)
  .route('/issued/:number', issuedPackageView)
  .route('/issued/:number/:screen', issuedPackageView)
  .route('/history', historyView)
  .route('/history/:day', dayView)
  .route('/history/day/:day', dayView)
  .route('/plate/:plate', (p, app) => plateView(p, app, 'summary'))
  .route('/plate/:plate/scans', (p, app) => plateView(p, app, 'scans'))
  .route('/plate/:plate/lists', (p, app) => plateView(p, app, 'lists'))
  .route('/import', lazyView('Import lists', () => import('./ui/views/importView').then((m) => m.importView)))
  .route('/settings', settingsView)
  .route('/settings/:page', settingsView);

// PlateWatch backend (docs/BACKEND.md): development host + sync, only when configured in Settings.
installBackend(() => app.settings);
// The officer at the shutter: read from the app's settings from the first capture (review R06).
useSafetySettings(() => app.settings);
setInfringementWizard(openInfringementWizard);
setServiceFlow(openServiceSheet);
// A saved change goes to the backend, and a timing or sighting re-plans the segment alarm.
setOutboxHook(() => { requestSync(); void alarmsChanged(); });

await app.start();
// Owner 31/12/2026: Android's Back button and the swipes step one page at a time.
installBackButton();
installSwipes(app);
// D51/D52: on a server with accounts, the officer signs in, unlocks after idle and signs on for duty.
setHeaderChip(() => dutyChipButton(app));
mountSignInGate(app);
await installAccount({ settings: () => app.settings, save: (patch) => app.updateSettings(patch), patrolling: patrolRunning });
// Review R03: rows queued before 1.6.7 go to the server connected now that settings are loaded.
await bindLegacyQueue();
// Owner 31/12/2026: lists changed from the console or another handset, one message per sync.
onListsArrived(({ lists, first }) => app.toast(
  lists.length === 1 ? `${lists[0]!.name} updated.` : `${lists.length.toLocaleString('en-AU')} lists ${first ? 'received' : 'updated'}.`,
  'info', first && lists.length > 1 ? { to: '/lists' } : { lists: lists.map((l) => l.id) },
));
startSyncLoop();
// Android app updates (docs/ANDROID-RELEASES.md): live web updates apply at the next restart; a new APK is offered.
// One kept from before the update was installed goes; the check says so again if one is still waiting.
notices.drop('app-update');
installUpdateChecks(() => app.settings.backendUrl, (version) => app.toast(`PlateWatch ${version} ready to install.`, 'info', { to: '/settings/updates', key: 'app-update' }));
// Field test 2026-12-07 1.3: timings close at the end of their restriction period whichever view is open.
installTimingSweep(() => app.update());
// Field test 2026-12-07 item 4: the pre-expiry segment alarm (native on Android, in the app otherwise).
installSegmentAlarms(() => ({ lead: app.settings.alarmLeadMinutes, headsUp: app.settings.alarmHeadsUp !== false }));
// Printing (workplan 17/12/2026, P0.2): on start and resume, note in diagnostics if the chosen printer is no longer paired.
void checkChosenPrinter();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkChosenPrinter(); });
mountSegmentAlarmOverlay(app);
// Field test 2026-12-08 item 5: a background sample every 5 min while any timing is open.
installBackgroundSamples();
// WS3 2.5 (OQ30-12): payment lookups that found the API offline are retried when the connection returns.
const retryLookups = () => {
  if (!backendConfigured()) return;
  void retryUncheckedLookups({ sessions: paymentSessions, officer: () => officerNumber(app.settings.officerNumber), online: () => navigator.onLine }).catch(() => undefined);
};
window.addEventListener('online', retryLookups);
setInterval(retryLookups, 60_000);
retryLookups();
void loadOffenceTable();
// Officer safety (owner 25/11/2026): hot-list pop-up, Code 1, branch alarms — above every screen.
await startSafety(() => app.settings);
void installHardwareSos();
// Owner 12/12/2026: in-app alarms on the alarm channel at the officer's own volume.
if (hasPatrol()) setAlarmOutput((kind, volume, vibrate) => patrol.alarm({ kind, volume, vibrate }));
mountSafetyOverlay(app);

// Ask the browser not to evict evidence under storage pressure.
void navigator.storage?.persist?.().catch(() => false);

// Apply retention policy.
if (app.settings.retentionDays > 0) {
  void purgeScansOlderThan(app.settings.retentionDays)
    .then((n) => n && app.toast(`${n} old scan record(s) removed.`, 'info'))
    .catch((e: unknown) => console.warn('[retention]', e));
}

// Load the OCR engine while the officer is still on the home screen.
const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1500));
idle(() => void warmUpOcr().catch((e: unknown) => console.warn('[ocr] warm-up failed', e)));

// Service worker: web/PWA only. The APK already ships every asset locally.
if ('serviceWorker' in navigator && import.meta.env.PROD && !Capacitor.isNativePlatform()) {
  registerSW({
    immediate: true,
    onNeedRefresh() {
      app.toast('Update installed · reopen app.', 'info');
    },
    onOfflineReady() {
      app.toast('Ready to work offline.', 'success');
    },
  });
}
