/**
 * D51/D52 handset screens (design approved 19/12/2026): A sign-in, B set PIN, C device unlock,
 * D officer number + PIN, 1 "Sign on for duty" (Code 2) after sign-in, 2 the "Code 2 logged"
 * confirmation. Drawn above every screen and below the safety overlay, so a hot-list hit or a
 * Code 1 still shows while the handset is locked. SOS stays on the lock screens.
 */
import { html, nothing, render, type TemplateResult } from 'lit-html';
import {
  accountState, chooseNewPassword, dismissCode2, onAccountChange, setPin, signIn, signOnCode2, signOutHere, unlockWithDevice, unlockWithPin, usePin,
} from '../lib/account';
import { BackendError } from '../lib/backend';
import { dutyChip, keypad, PIN_LENGTH, pinProblem } from '../lib/handsetAuth';
import { raiseCode1 } from '../lib/safety';
import type { App } from './app';
import { icon } from './components';

/** The duty chip in the top bar (design 2): tapping it opens Settings, where Duty is. */
export function dutyChipButton(app: App): TemplateResult | typeof nothing {
  const s = accountState();
  if (s.phase !== 'ready') return nothing;
  const chip = dutyChip(s.duty);
  const tone = chip.code === 'code2' ? 'bg-active text-white' : chip.code === 'code26' ? 'bg-alert text-neutral-900' : 'bg-white/15 text-white';
  return html`<button type="button" class="mr-1 min-h-9 shrink-0 rounded-full px-3 text-xs font-bold tracking-wide whitespace-nowrap ${tone}" data-testid="duty-chip" data-code=${chip.code}
    aria-label=${`Duty: ${chip.label}. Open duty settings.`} @click=${() => app.navigate('/settings')}>${chip.label}</button>`;
}

export function mountSignInGate(app: App): void {
  const host = document.createElement('div');
  host.id = 'sign-in-gate';
  document.body.appendChild(host);

  let email = '';
  let password = '';
  let newPassword = '';
  let newPassword2 = '';
  let pin = '';
  let firstPin = '';
  let badge = '';
  let note = '';
  let error = '';
  let busy = false;
  let confirmation = 0;
  let deviceAsked = false;
  let lastPhase = accountState().phase;

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    busy = true;
    error = '';
    draw();
    try {
      await fn();
    } catch (e) {
      error = e instanceof BackendError && e.status === 0 ? 'No connection. Try again when connected.' : (e as Error).message;
    } finally {
      busy = false;
      draw();
    }
  };

  const sos = () => html`<button type="button" class="btn min-h-11 min-w-11 bg-emergency px-3 font-bold text-white" aria-label="Raise Code 1" data-testid="lock-sos"
    @click=${() => void raiseCode1({ cause: 'duress' })}>SOS</button>`;

  const shell = (body: TemplateResult, opts: { sos?: boolean } = {}) => html`<div class="fixed inset-0 z-[72] flex flex-col overflow-auto bg-surface" role="dialog" aria-modal="true" tabindex="-1" data-back-leaves data-testid="sign-in-gate" data-phase=${accountState().phase}>
    <div class="bg-primary pt-[var(--safe-top)] text-white">
      <div class="mx-auto flex max-w-md items-center gap-2 px-4 py-3">
        <span class="flex-1 text-md font-bold">PlateWatch</span>${opts.sos ? sos() : nothing}
      </div>
    </div>
    <main class="mx-auto grid w-full max-w-md gap-4 px-4 pt-6 pb-[calc(env(safe-area-inset-bottom)+2rem)]">${body}</main>
  </div>`;

  const problem = () => (error ? html`<p class="rounded-md border-l-4 border-alert bg-alert-bg px-3 py-2 text-sm font-medium text-alert-strong" role="alert" data-testid="gate-error">${error}</p>` : nothing);

  const dots = (value: string) => html`<div class="flex justify-center gap-3" aria-label=${`${value.length} of ${PIN_LENGTH} digits`} data-testid="pin-dots">
    ${Array.from({ length: PIN_LENGTH }, (_, i) => html`<span class="h-4 w-4 rounded-full border-2 border-primary ${i < value.length ? 'bg-primary' : ''}"></span>`)}</div>`;

  const pad = (press: (key: string) => void) => html`<div class="mx-auto grid w-full max-w-xs grid-cols-3 gap-3" data-testid="pin-pad">
    ${['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) => k
      ? html`<button type="button" class="btn-secondary min-h-14 text-xl font-bold" data-key=${k} aria-label=${k === '⌫' ? 'Delete' : k} ?disabled=${busy} @click=${() => press(k)}>${k}</button>`
      : html`<span></span>`)}</div>`;

  /* A · email and password */
  const signInScreen = () => {
    const s = accountState();
    const submit = (e: Event) => {
      e.preventDefault();
      if (!email.trim() || !password) return void ((error = 'Enter your email and password.'), draw());
      void run(async () => {
        await signIn(email, password);
        password = '';
      });
    };
    return shell(html`
      ${s.assigned?.badge ? html`<p class="text-sm text-neutral-600" data-testid="gate-assigned">Assigned to officer <span class="font-plate font-semibold">${s.assigned.badge}</span> · ${s.assigned.name}</p>` : nothing}
      ${s.notice ? html`<p class="rounded-md border-l-4 border-pending bg-pending-bg px-3 py-2 text-sm text-pending-strong" data-testid="gate-notice">${s.notice}</p>` : nothing}
      <form class="grid gap-4" @submit=${submit}>
        <label class="block"><span class="field-label">Government email</span>
          <input class="field" type="email" autocomplete="username" inputmode="email" data-testid="gate-email" .value=${email} @input=${(e: Event) => (email = (e.target as HTMLInputElement).value)} /></label>
        <label class="block"><span class="field-label">Password</span>
          <input class="field" type="password" autocomplete="current-password" data-testid="gate-password" .value=${password} @input=${(e: Event) => (password = (e.target as HTMLInputElement).value)} /></label>
        ${problem()}
        <button type="submit" class="btn-primary min-h-12" data-testid="gate-sign-in" ?disabled=${busy}>${busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p class="text-center text-sm text-neutral-600">Forgotten your password? Ask your compliance lead.</p>
      <p class="text-center text-sm"><button type="button" class="link" data-testid="gate-connection" @click=${() => app.navigate('/settings/connection')}>Server connection</button></p>`);
  };

  /* A temporary password is changed first. */
  const changePasswordScreen = () => shell(html`
    <h2 class="text-lg font-bold">Choose a new password</h2>
    <p class="text-sm text-neutral-600">Your password was temporary. At least 12 characters.</p>
    <form class="grid gap-4" @submit=${(e: Event) => {
      e.preventDefault();
      if (newPassword.length < 12) return void ((error = 'Use at least 12 characters.'), draw());
      if (newPassword !== newPassword2) return void ((error = 'The two passwords differ.'), draw());
      void run(async () => {
        await chooseNewPassword(newPassword);
        newPassword = newPassword2 = '';
      });
    }}>
      <label class="block"><span class="field-label">New password</span>
        <input class="field" type="password" autocomplete="new-password" data-testid="gate-new-password" .value=${newPassword} @input=${(e: Event) => (newPassword = (e.target as HTMLInputElement).value)} /></label>
      <label class="block"><span class="field-label">Again</span>
        <input class="field" type="password" autocomplete="new-password" data-testid="gate-new-password-2" .value=${newPassword2} @input=${(e: Event) => (newPassword2 = (e.target as HTMLInputElement).value)} /></label>
      ${problem()}
      <button type="submit" class="btn-primary min-h-12" data-testid="gate-save-password" ?disabled=${busy}>Save password</button>
    </form>`);

  /* B · set the PIN, typed twice */
  const setPinScreen = () => {
    const badgeNo = accountState().session?.account.badgeNumber ?? '';
    const press = (k: string) => {
      error = '';
      pin = keypad(pin, k);
      if (pin.length < PIN_LENGTH) return draw();
      if (!firstPin) {
        const p = pinProblem(pin, badgeNo);
        if (p) {
          error = p;
          pin = '';
        } else {
          firstPin = pin;
          pin = '';
        }
        return draw();
      }
      if (pin !== firstPin) {
        error = 'The PINs differ. Enter a new PIN.';
        pin = firstPin = '';
        return draw();
      }
      const chosen = pin;
      void run(async () => {
        try {
          await setPin(chosen);
        } finally {
          pin = firstPin = '';
        }
      });
    };
    return shell(html`
      <div class="text-center"><h2 class="text-lg font-bold">Set your PIN</h2>
        <p class="text-sm text-neutral-600">Officer <span class="font-plate">${badgeNo}</span> · ${PIN_LENGTH} digits</p></div>
      <p class="text-center font-medium" data-testid="pin-step">${firstPin ? 'Enter it again' : 'Enter a new PIN'}</p>
      ${dots(pin)}${problem()}${pad(press)}
      <p class="text-center text-sm text-neutral-600">Used after 15 minutes idle.</p>`);
  };

  /* C · device unlock (idle under 15 minutes) */
  const deviceScreen = () => {
    if (!deviceAsked) {
      deviceAsked = true;
      queueMicrotask(() => void unlockWithDevice());
    }
    return shell(html`
      ${chipLine()}
      <div class="grid justify-items-center gap-3 pt-8 text-center">
        <span class="text-primary">${icon('lock', 'h-12 w-12')}</span>
        <h2 class="text-lg font-bold">PlateWatch is locked</h2>
        <p class="text-neutral-600">Touch the sensor or use your screen lock</p>
        <button type="button" class="btn-primary min-h-12 w-full" data-testid="gate-device-unlock" @click=${() => void unlockWithDevice()}>Unlock</button>
        <button type="button" class="link text-sm" data-testid="gate-use-pin" @click=${() => usePin()}>Use officer number and PIN</button>
      </div>`, { sos: true });
  };

  /* D · officer number and PIN (idle 15 minutes or more) */
  const pinScreen = () => {
    if (!badge) badge = accountState().session?.account.badgeNumber ?? '';
    const press = (k: string) => {
      error = '';
      pin = keypad(pin, k);
      if (pin.length < PIN_LENGTH) return draw();
      const tried = pin;
      pin = '';
      void run(async () => {
        const out = await unlockWithPin(badge, tried);
        if (!out.ok && out.message) error = out.message;
      });
    };
    return shell(html`
      ${chipLine()}
      <div class="grid justify-items-center gap-1 text-center"><span class="text-primary">${icon('lock', 'h-8 w-8')}</span></div>
      <label class="block"><span class="field-label">Officer number</span>
        <input class="field font-plate" inputmode="numeric" maxlength="12" autocomplete="off" data-testid="gate-badge" .value=${badge} @input=${(e: Event) => (badge = (e.target as HTMLInputElement).value.trim())} /></label>
      <span class="field-label">PIN</span>
      ${dots(pin)}${problem()}${pad(press)}
      <p class="text-center text-sm"><button type="button" class="link" data-testid="gate-use-email" @click=${() => void run(signOutHere)}>Use email and password instead</button></p>`, { sos: true });
  };

  const chipLine = () => {
    const chip = dutyChip(accountState().duty);
    return chip.code === 'off' ? nothing : html`<p class="text-center"><span class="rounded-full px-3 py-1 text-xs font-bold ${chip.code === 'code2' ? 'bg-active text-white' : 'bg-alert text-neutral-900'}">${chip.label}</span></p>`;
  };

  /* 1 · sign on for duty, after sign-in while off duty */
  const code2Sheet = () => {
    const a = accountState().session?.account;
    return html`<div class="fixed inset-0 z-[71] flex items-end justify-center bg-black/40" role="dialog" aria-modal="true" aria-labelledby="code2-title" data-testid="code2-sheet">
      <div class="w-full max-w-md rounded-t-xl border border-neutral-200 bg-surface p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-xl">
        <h2 id="code2-title" class="text-lg font-bold">Sign on for duty</h2>
        <p class="mt-1 text-sm text-neutral-600">${[a?.name, a?.badgeNumber, a?.team ? `Team ${a.team}` : ''].filter(Boolean).join(' · ')}</p>
        <button type="button" class="btn mt-4 min-h-14 w-full bg-active text-lg font-bold text-white" data-testid="code2-sign-on" ?disabled=${busy}
          @click=${() => void run(async () => {
            await signOnCode2(note);
            note = '';
            confirmation = Date.now();
            setTimeout(draw, 4100);
          })}>CODE 2 — AVAILABLE</button>
        <label class="mt-3 block"><span class="field-label">Note (optional)</span>
          <input class="field" maxlength="200" data-testid="code2-note" .value=${note} @input=${(e: Event) => (note = (e.target as HTMLInputElement).value)} /></label>
        ${problem()}
        <button type="button" class="btn-secondary mt-3 w-full" data-back data-testid="code2-not-now" @click=${() => { error = ''; dismissCode2(); }}>Not now</button>
      </div>
    </div>`;
  };

  /* 2 · confirmation */
  const confirmed = () => html`<div class="pointer-events-none fixed inset-x-0 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-[71] flex justify-center p-3" aria-live="assertive">
    <div class="civic-notification w-full max-w-md rounded-md border-2 border-active bg-surface px-4 py-3 shadow-lg" data-testid="code2-logged">
      <p class="flex items-center gap-2 font-bold text-active-strong">${icon('checkCircle', 'h-5 w-5')}Code 2 logged · you are on duty</p>
      <p class="text-sm text-neutral-700">Your supervisor and dispatch can see you.</p>
    </div>
  </div>`;

  function draw(): void {
    const s = accountState();
    if (s.phase !== lastPhase) {
      // A new screen starts clean.
      error = '';
      pin = firstPin = '';
      if (s.phase !== 'locked') deviceAsked = false;
      if (s.phase === 'signedOut') badge = '';
      lastPhase = s.phase;
    }
    if (s.phase === 'locked' && s.lock !== 'device') deviceAsked = false;
    // While signed out, the server connection in Settings stays reachable (DTS).
    const atConnection = location.hash === '#/settings/connection';
    let view: TemplateResult | typeof nothing = nothing;
    if (s.phase === 'signedOut') view = atConnection ? nothing : signInScreen();
    else if (s.phase === 'changePassword') view = changePasswordScreen();
    else if (s.phase === 'setPin') view = setPinScreen();
    else if (s.phase === 'locked') view = s.lock === 'device' ? deviceScreen() : pinScreen();
    else if (s.phase === 'ready' && s.offerCode2) view = code2Sheet();
    const recent = Date.now() - confirmation < 4000;
    render(html`${view}${recent && s.phase === 'ready' ? confirmed() : nothing}`, host);
    shield(view !== nothing && s.phase !== 'ready');
  }

  /**
   * While sign-in or unlock is needed, everything under the gate is inert (no Tab, no Enter, no
   * screen reader) and focus moves into the gate. The safety overlay stays live above it.
   */
  function shield(on: boolean): void {
    for (const el of Array.from(document.body.children) as HTMLElement[]) {
      if (el === host || el.id === 'safety-overlay') continue;
      if (on && !el.inert) {
        el.inert = true;
        el.dataset.gateInert = '';
      } else if (!on && el.dataset.gateInert !== undefined) {
        el.inert = false;
        delete el.dataset.gateInert;
      }
    }
    if (on && !host.contains(document.activeElement)) {
      // The first field, else the gate itself: never a button such as SOS, which Enter would press.
      const target = host.querySelector<HTMLElement>('input:not([disabled])') ?? host.querySelector<HTMLElement>('[data-testid=sign-in-gate]');
      target?.focus({ preventScroll: true });
    }
  }

  onAccountChange(() => {
    draw();
    app.update();
  });
  window.addEventListener('hashchange', draw);
  draw();
}
