/**
 * The mark-up return alarm in the app (workplan 17/12/2026 package 5).
 * - Browser build: the return itself ("Rescan now"), one per street side and pass, full screen
 *   above every view, soonest first, one at a time, with Confirm or Snooze 5 min. It sounds once
 *   for a minute, then waits silently; no automatic repeat. (The Android app rings natively over
 *   the lock screen instead: SegmentAlarms.java.) The browser must be open for it to sound.
 * - Both: silent notices: the optional heads-up, and a return the restriction end makes
 *   unreachable (with the vehicles it covers).
 * Below the officer-safety overlay (z-index), which always stays on top.
 */
import { html, nothing, render } from 'lit-html';
import { feedback } from '../lib/feedback';
import { alarmScreen, betweenText, displayName, sounding, type AlarmEntry } from '../lib/segmentAlarm';
import { alarmState, answerAlarm, dismissNotice, onAlarmChange } from '../lib/segmentAlarmRuntime';
import { formatStamp } from '../lib/time';
import type { App } from './app';
import { icon } from './components';

const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });

export function mountSegmentAlarmOverlay(app: App): void {
  const host = document.createElement('div');
  host.id = 'segment-alarm-overlay';
  document.body.appendChild(host);
  let lastBeep = 0;

  // Interaction required: amber, as the hot-list pop-up (red stays reserved for Code 1).
  // Owner 09/12/2026: in parts (alarmScreen), balanced lines, no runt line; as the Android alarm.
  const alarm = (e: AlarmEntry, waiting: number, a = alarmScreen(e)) => html`<div class="fixed inset-0 z-[70] grid place-items-center bg-overlay p-4" role="alertdialog" aria-modal="true" aria-labelledby="segment-alarm-title" data-testid="segment-alarm" data-list=${e.listId} data-stage=${e.stage}>
    <section class="grid w-full max-w-md gap-2 rounded-md border-4 border-alert bg-surface p-5 text-center shadow-xl">
      <span class="mx-auto text-alert-strong">${icon('alert', 'h-12 w-12', 2.5)}</span>
      <p class="text-sm font-bold tracking-[0.08em] text-alert-strong" data-testid="segment-alarm-headline">${a.headline}</p>
      <h2 id="segment-alarm-title" class="text-2xl font-extrabold text-balance text-neutral-900">${a.street}</h2>
      ${a.side ? html`<p class="text-base font-semibold text-neutral-700" data-testid="segment-alarm-side">${a.side}</p>` : nothing}
      ${a.between ? html`<p class="mt-1 text-lg text-balance text-neutral-800" data-testid="segment-alarm-between">${a.between}</p>` : nothing}
      <p class="text-lg text-neutral-800" data-testid="segment-alarm-detail">${a.detail}</p>
      ${a.time ? html`<p class="text-xl font-bold text-neutral-900" data-testid="segment-alarm-time">${a.time}</p>` : nothing}
      ${waiting ? html`<p class="text-sm text-neutral-600" data-testid="segment-alarm-waiting">${waiting} more side${waiting === 1 ? '' : 's'} due after this one</p>` : nothing}
      <button class="btn-secondary mt-2 min-h-11 w-full text-balance" data-testid="alarm-map" @click=${async () => {
        await answerAlarm(e.key, 'confirm');
        app.navigate(`/map?list=${encodeURIComponent(e.listId)}`);
      }}>Confirm &amp; open map</button>
      <div class="mt-3 grid grid-cols-2 gap-3">
        <button type="button" class="btn-secondary min-h-14 gap-2 text-lg whitespace-nowrap" data-testid="alarm-snooze" aria-label="Snooze 5 minutes" @click=${() => void answerAlarm(e.key, 'snooze')}>${icon('bell', 'h-6 w-6')}5\u00a0min</button>
        <button type="button" class="btn-primary min-h-14 text-lg" data-testid="alarm-confirm" @click=${() => void answerAlarm(e.key, 'confirm')}>Confirm</button>
      </div>
    </section>
  </div>`;

  const notices = (list: AlarmEntry[]) => html`<div class="fixed inset-x-0 bottom-0 z-[60] grid gap-2 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
    ${list.map((e) => html`<div class="card flex items-start gap-3 border-2 border-neutral-300 shadow-lg" role="status" data-testid="alarm-notice" data-list=${e.listId} data-kind=${e.status === 'shown' ? 'heads-up' : 'deferred'}>
      <span class="mt-0.5 text-neutral-600">${icon('clock', 'h-5 w-5')}</span>
      <div class="min-w-0 flex-1 text-sm">
        <p class="font-semibold text-neutral-900">${displayName(e.street)}${e.between ? ` · ${betweenText(e.between)}` : ''}</p>
        ${e.status === 'shown'
          ? html`<p class="text-neutral-700" data-testid="alarm-heads-up">Return <span class="font-plate">${hhmm(e.expiresAt)}</span> · ${e.scanCount} ${e.scanCount === 1 ? 'vehicle' : 'vehicles'}</p>`
          : html`<p class="text-neutral-700">${e.scanCount} ${e.scanCount === 1 ? 'vehicle' : 'vehicles'}: return due <span class="font-plate">${formatStamp(e.expiresAt)}</span>, after the restriction ends at <span class="font-plate">${hhmm(e.restrictionEndsAt)}</span>. No alarm sounds.</p>`}
      </div>
      <button type="button" class="btn-secondary shrink-0" data-testid="alarm-notice-ok" @click=${() => dismissNotice(e.key)}>OK</button>
    </div>`)}
  </div>`;

  const draw = () => {
    const now = Date.now();
    const s = alarmState(now);
    const head = s.native ? undefined : s.head;
    if (head && sounding(head, now) && now - lastBeep > 2_500) {
      lastBeep = now;
      feedback('alarm', { vibrate: app.settings.vibrate, sound: true });
    }
    render(html`${s.notices.length ? notices(s.notices) : nothing}${head ? alarm(head, s.waiting) : nothing}`, host);
  };

  onAlarmChange(draw);
  setInterval(() => alarmState().head && draw(), 1000);
  draw();
}
