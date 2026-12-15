import { html, nothing, render, svg } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { declination, deviceAzimuth, facing, smoothAzimuth, type Bearing, type OrientationSample } from '../lib/patrolCompass';
import { headingLabel, usableHeading } from '../lib/patrolMap';
import type { GeoFix } from '../lib/types';

type Permission = { requestPermission?: (absolute?: boolean) => Promise<string> };

// Re-entering Map from a list should not require a second tap. Never persist readings.
let enabledThisPage = false;

/** Local to the visible map. Sensor ticks update only the dial and own marker. */
export function patrolCompass(notice: (message: string) => void) {
  let dial: HTMLButtonElement | undefined;
  let offline: SVGElement | undefined;
  let google: SVGElement | undefined;
  let trailing: number | undefined;
  let course: number | null = null;
  let correction: number | null = null;
  let magnetic = false;
  let azimuth: number | null = null;
  let lastSample = 0;
  let lastDraw = -Infinity;
  let expiry: number | undefined;
  let listening = false;
  let closed = false;
  const permission = window.DeviceOrientationEvent as Permission | undefined;
  const orientation = screen.orientation;
  const angle = () => orientation?.angle ?? window.orientation ?? 0;

  function reading(): Bearing | null {
    if (azimuth !== null) return facing(azimuth, magnetic, correction);
    return course === null ? null : { degrees: course, source: 'GPS' };
  }

  function draw() {
    const value = reading();
    const degrees = value ? Math.round(value.degrees) % 360 : null;
    for (const wedge of [offline, google]) {
      if (!wedge) continue;
      wedge.style.display = degrees === null ? 'none' : '';
      wedge.style.transform = `rotate(${degrees ?? 0}deg)`;
    }
    if (!dial) return;
    const label = degrees === null ? 'North up' : headingLabel(degrees);
    const source = value?.source === 'GPS' ? 'GPS course' : value?.source === 'True' ? 'Facing · true north'
      : value?.source === 'Mag' ? 'Facing · magnetic north' : 'Device heading';
    dial.title = granted ? 'About this direction' : 'Enable handset compass';
    dial.setAttribute('aria-label', value ? `${source} ${label}, ${degrees} degrees` : 'North up, heading unavailable');
    render(html`
      <svg width="52" height="48" viewBox="0 0 52 48" aria-hidden="true">
        <circle cx="26" cy="25" r="17" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-dasharray="1 3.45"/>
        <g fill="currentColor" text-anchor="middle" font-weight="700" font-size="9">
          <text x="26" y="9" fill="var(--civic-accent)">N</text>
          <text x="48" y="28">E</text><text x="4" y="28">W</text><text x="26" y="48">S</text>
        </g>
        ${value ? svg`<g data-testid="compass-needle" transform=${`rotate(${degrees} 26 25)`}>
          <path d="M26 11L32 29L26 26L20 29Z" fill="var(--civic-accent)"/>
          <path d="M26 39L22 29L26 28L30 29Z" fill="white" opacity=".6"/>
        </g>` : nothing}
      </svg>
      <span class="font-mono text-xs font-bold leading-none">${value ? `${label} ${degrees}°` : label}</span>
      <span class="text-[10px] leading-none text-white/80">${!granted ? (value ? 'GPS · Enable' : 'Enable') : value?.source ?? 'No bearing'}</span>
    `, dial);
  }

  function reset() {
    clearTimeout(expiry);
    clearTimeout(trailing);
    azimuth = null;
    lastDraw = -Infinity;
    draw();
  }
  function sample(e: Event) {
    const event = e as unknown as OrientationSample;
    if (document.hidden || ((!event.absolute || event.alpha == null) && event.webkitCompassHeading == null)) return;
    const now = performance.now();
    const raw = deviceAzimuth(event, angle());
    if (raw === null) { if (azimuth !== null) reset(); return; }
    // Android's rotation vector and WebKit's compass use magnetic north. Other
    // absolute providers may already be corrected, so leave their reference alone.
    magnetic = event.webkitCompassHeading != null || /Android/i.test(navigator.userAgent);
    azimuth = smoothAzimuth(azimuth, raw, now - lastSample);
    lastSample = now;
    clearTimeout(expiry);
    expiry = window.setTimeout(reset, 5000);
    clearTimeout(trailing);
    const paint = () => { lastDraw = performance.now(); draw(); };
    if (now - lastDraw >= 60) paint();
    else trailing = window.setTimeout(paint, 60 - (now - lastDraw));
  }
  function listen() {
    if (closed || listening || document.hidden) return;
    listening = true;
    window.addEventListener('deviceorientationabsolute', sample);
    window.addEventListener('deviceorientation', sample);
  }
  function stop() {
    window.removeEventListener('deviceorientationabsolute', sample);
    window.removeEventListener('deviceorientation', sample);
    listening = false;
    reset();
  }
  let granted = enabledThisPage || !permission?.requestPermission;
  const visibility = () => { if (document.hidden) stop(); else if (granted) listen(); };
  async function explain() {
    if (!granted && permission?.requestPermission) {
      try { granted = await permission.requestPermission(true) === 'granted'; } catch { granted = false; }
      if (closed) return;
      if (!granted) return notice('Compass permission denied. GPS shows travel direction only.');
      enabledThisPage = true;
      listen();
      draw();
      return;
    }
    if (permission?.requestPermission && azimuth === null && enabledThisPage) {
      // A platform setting may have changed since permission was first granted.
      try {
        if (await permission.requestPermission(true) !== 'granted') {
          enabledThisPage = granted = false;
          stop();
        }
      } catch { /* Preserve GPS fallback if the platform refuses the request. */ }
      if (closed) return;
    }
    const source = reading()?.source;
    notice(source === 'GPS' ? 'GPS shows travel, not facing. Hold the phone level for compass readings.'
      : source === 'True' ? 'Top of phone relative to true north, corrected locally. Keep away from metal.'
      : source === 'Mag' ? 'Top of phone relative to magnetic north. True north correction unavailable.'
      : source === 'Device' ? 'Top of phone relative to device north. Hold level and away from metal.'
      : 'North is up. Hold the phone level and away from metal. No direction reading yet.');
  }
  const attach = (el?: Element) => { dial = el as HTMLButtonElement | undefined; draw(); };
  const marker = (el?: Element) => { offline = el as SVGElement | undefined; draw(); };
  return {
    start() {
      document.addEventListener('visibilitychange', visibility);
      orientation?.addEventListener('change', reset);
      visibility();
    },
    close() {
      closed = true;
      document.removeEventListener('visibilitychange', visibility);
      orientation?.removeEventListener('change', reset);
      dial = undefined;
      offline = google = undefined;
      stop();
    },
    position(fix: GeoFix | null) {
      correction = fix ? declination(fix.latitude, fix.longitude) : null;
      course = fix && fix.speed !== 0 ? usableHeading(fix.heading) : null;
      draw();
    },
    marker,
    googleMarker(el?: SVGElement) { google = el; draw(); },
    button: () => html`<button type="button" ${ref(attach)} data-testid="compass" @click=${explain}
      class="absolute top-32 right-3 z-20 flex h-[76px] w-[76px] flex-col items-center justify-center gap-0.5 rounded-2xl border border-primary-light/60 bg-primary-dark text-white shadow-lg"></button>`,
  };
}
