import { html, nothing, render, svg } from 'lit-html';
import { ref } from 'lit-html/directives/ref.js';
import { declination, deviceAzimuth, facing, nearestTurn, smoothAzimuth, type Bearing, type OrientationSample } from '../lib/patrolCompass';
import { headingLabel, usableHeading } from '../lib/patrolMap';
import type { GeoFix } from '../lib/types';
import { mapRound } from './patrolControls';

type Permission = { requestPermission?: (absolute?: boolean) => Promise<string> };

/** Ticks every 10° round the rim, open where the cardinal letters sit. */
const TICKS = Array.from({ length: 36 }, (_, i) => i * 10).filter((d) => Math.min(d % 90, 90 - (d % 90)) > 10).map((d) => {
  const [x, y] = [Math.sin(d * Math.PI / 180), -Math.cos(d * Math.PI / 180)];
  return `M${(28 + 21.5 * x).toFixed(1)} ${(28 + 21.5 * y).toFixed(1)}L${(28 + 24.5 * x).toFixed(1)} ${(28 + 24.5 * y).toFixed(1)}`;
}).join('');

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
  /** The needle's angle, counted past 360 so a turn through north takes the short way. */
  let turn: number | null = null;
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
    turn = degrees === null ? null : nearestTurn(turn, degrees);
    if (!dial) return;
    const label = degrees === null ? 'North up' : headingLabel(degrees);
    const source = value?.source === 'GPS' ? 'GPS course' : value?.source === 'True' ? 'Facing · true north'
      : value?.source === 'Mag' ? 'Facing · magnetic north' : 'Device heading';
    dial.title = granted ? 'About this direction' : 'Enable handset compass';
    dial.setAttribute('aria-label', value ? `${source} ${label}, ${degrees} degrees` : 'North up, heading unavailable');
    render(html`
      <span class="${mapRound} h-14 w-14 group-active:border-accent group-focus-visible:border-accent">
        <svg class="h-full w-full" viewBox="1 1 54 54" aria-hidden="true">
          <path d=${TICKS} stroke="currentColor" stroke-opacity=".5"/>
          <g fill="currentColor" text-anchor="middle" font-weight="700" font-size="9">
            <text x="28" y="11.5" font-size="10" fill="var(--civic-accent)">N</text>
            <text x="48.5" y="31.2">E</text><text x="7.5" y="31.2">W</text><text x="28" y="51">S</text>
          </g>
          ${value ? svg`<g data-testid="compass-needle" class="origin-[28px_28px] transition-transform duration-150 ease-linear motion-reduce:transition-none">
            <path d="M28 12L33 28H23Z" fill="var(--civic-accent)"/>
            <path d="M28 44L23 28H33Z" fill="currentColor" fill-opacity=".6"/>
          </g>` : nothing}
          <circle cx="28" cy="28" r="2.5" fill="var(--civic-primary-dark)" stroke="currentColor" stroke-width="1.5"/>
        </svg>
      </span>
      <span class="absolute right-0 bottom-full mb-1 flex flex-col items-center gap-0.5 rounded-lg border border-primary-light bg-primary-dark px-1.5 py-1 leading-none whitespace-nowrap text-white shadow-lg">
        <span class="font-mono text-xs font-bold leading-none">${value ? `${label} ${degrees}°` : label}</span>
        <span class="text-[10px] leading-none text-white/80">${!granted ? (value ? 'GPS · Enable' : 'Enable') : value?.source ?? 'No bearing'}</span>
      </span>
    `, dial);
    // Set from script: the content security policy drops a style attribute in the markup.
    const needle = dial.querySelector<SVGElement>('[data-testid=compass-needle]');
    if (needle) needle.style.transform = `rotate(${turn}deg)`;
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
    /** The dial, last in the map's bottom row, with its reading above it (owner 25/12/2026). */
    button: () => html`<button type="button" ${ref(attach)} data-testid="compass" @click=${explain}
      class="group pointer-events-auto relative -mr-1 h-14 w-14 shrink-0 focus:outline-none"></button>`,
  };
}
