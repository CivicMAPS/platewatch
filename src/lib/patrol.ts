import type { LogoRead } from './logoMake';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NoReadChoice, RegoCheck } from './regoCheck';
import type { TextLine } from './nativeOcr';
import type { AlertSpec, ButtonId, ConfirmSpec } from './patrolAlert';
import type { PatrolLifecycleEvent } from './patrolDiag';

export type PatrolMode = 'walking' | 'vehicle';
export type CaptureMode = 'single' | 'multi';

export interface Sighting {
  /** Plate read by ML Kit, cleaned up by PlateRules; empty for a shutter capture where no plate-shaped text was read. */
  plate:string;
  /** The ML Kit line as read, before clean-up (e.g. "1QRX6QX" for plate 1QR6QX). */
  raw?:string;
  at:number;
  path:string;
  x:number;
  y:number;
  width:number;
  height:number;
  /** Badge or model text (NISSAN, HILUX) seen on screen around the capture: the make, never the plate. */
  badge?:string;
  /** State printed on the plate (NSW, VIC, QLD, SA, WA, TAS, ACT, NT): the state of registration. */
  state?:string;
  /** Set at ingest: 'ocr' when `state` was read on the plate, else 'inferred' (the patrol area's state). */
  stateSource?:'ocr'|'inferred'|'officer';
  /** True when the officer pressed the shutter; false for an automatic Multi capture. */
  manual?:boolean;
  zoom?:number;
  captureMode?:CaptureMode;
  /**
   * Capture workplan M0: wall-clock time of the first frame that read this car (automatic captures,
   * native builds that report it). With `at`, how long the car was read before it was captured.
   */
  firstSeenAt?:number;
}

/** Battery, charging, battery temperature and Android thermal status (0 none … 6 shutdown). */
export interface DeviceStatus {
  battery?:number;
  charging?:boolean;
  batteryTempC?:number;
  thermal?:number;
}

/** Recognition and power counters reported every 30 s while diagnostics are on. */
export interface PatrolStats extends DeviceStatus {
  patrolMode:PatrolMode;
  captureMode:CaptureMode;
  seconds:number;
  /**
   * Camera frames in this window, each counted once (field test 2026-12-07 6.3): `reads` OCR runs
   * started, `dropped` allowed reads skipped while OCR was busy, `paced` frames with no read
   * allowed. frames == reads + dropped + paced.
   */
  frames?:number;
  reads?:number;
  dropped?:number;
  paced?:number;
  /** OCR runs started and finished in this window (a window stays open while a run is in flight). */
  ocrDone?:number;
  /** Null for windows under 5 s (the end of a patrol), where only the raw counts mean anything. */
  framesPerMinute:number|null;
  readsPerMinute:number|null;
  /** Mean time of the OCR runs this window started and finished. */
  ocrMsAvg:number;
  lines:number;
  plateLines:number;
  captures:number;
  zoom:number;
  zoomMin:number;
  zoomMax:number;
  frameWidth:number;
  frameHeight:number;
  /** The part of the frame shown on screen (the analysis crop shared with the preview). */
  cropWidth?:number;
  cropHeight?:number;
  /** Size of the image OCR reads: the guide box cut from the native frame (field test item 2). */
  ocrWidth?:number;
  ocrHeight?:number;
  /**
   * Heat (17 Dec 2026): level used for pacing (0 cool, 1 warm, 2 hot; the larger of `thermal` and the
   * headroom forecast), the 30 s thermal headroom forecast (1.0 = severe throttling; null when the
   * phone gives none), and the camera frame-rate cap applied (0 none) with its AE range ("15-15").
   */
  heatLevel?:number;
  /** 14:00 to 18:00 on the device clock: sooner warm level and the no-plate slowdown (17 Dec 2026). */
  hotHours?:boolean;
  headroom?:number|null;
  fpsCap?:number;
  fpsRange?:string|null;
  /** Plate-shaped lines ignored: outside the guide (walking) or the screen, or not plate-like (sign words). */
  outsideGuide?:number;
  notPlate?:number;
  /** Readings merged into an earlier capture instead of captured again. */
  variants?:number;
}

/** Lens zoom range and the streams actually bound (sizes upright, as PatrolStats frameWidth / frameHeight). */
export interface PatrolCameraInfo {
  zoomMin:number;
  zoomMax:number;
  /** Torch state when the camera started, and whether the camera has one. */
  torch?:boolean;
  torchAvailable?:boolean;
  cameraId?:string;
  analysisWidth?:number;
  analysisHeight?:number;
  analysisRotation?:number;
  analysisCropWidth?:number;
  analysisCropHeight?:number;
  previewWidth?:number;
  previewHeight?:number;
  /** Owner decision 2026-12-06: the camera was bound again (no frames within 2 s, or a camera error). */
  retry?:boolean;
  reason?:string;
}

/** Another reading of a captured plate (1QP6QX for 1QR6QX), offered at review instead of a second capture. */
export interface PlateVariant {
  plate:string;
  variant:string;
  /** The frame the variant was read in, saved like a sighting's, when it could be saved (field test item 8). */
  path?:string;
  x?:number;
  y?:number;
  width?:number;
  height?:number;
}

/**
 * Phase 02b (field test 15/12/2026): how many frames read each reading of a captured car, sent by
 * the patrol reader after the capture while the car stays in view (ReadVotes.java).
 */
export interface PlateVotes {
  /** The captured plate (the sighting's `plate`). */
  plate:string;
  /** The reading most frames agree on (ties: the latest). */
  leader:string;
  frames:number;
  votes:Record<string, number>;
  /** The camera's own number for this car: a later report with it replaces this one; another number is another count. */
  car:number;
  /** Silent Q tail check, with diagnostics on (QTail.java). */
  tails?:TailScore[];
}

/**
 * Owner 26/12/2026: how far the character at `at` (0 = first) looks like a Q, the middle of `frames`
 * measurements: about 0 for O and 0, 0 or less for D, above 0 with a tail. Logged beside the plate the
 * officer confirms and used for nothing else.
 */
export interface TailScore { at:number; frames:number; score:number }

/**
 * The review's readings ordered by frame counts: the reading most frames saw first when more frames
 * saw it than the capture's own reading; the others by count (first-read order on ties). Readings
 * only counted, never offered, are added. Without counts the readings are unchanged. A `listed` reading
 * (plate.ts listedReading) stays first whatever the counts.
 */
export function votedReadings(plate:string, candidates:readonly string[], votes:Record<string, number>|undefined, listed?:string):{plate:string; candidates:string[]} {
  if (!votes || !Object.keys(votes).length) return { plate, candidates:[...candidates] };
  const all = [...new Set([plate, ...candidates, ...Object.keys(votes)])];
  const n = (r:string) => votes[r] ?? 0;
  const order = all.map((r, i) => ({ r, i })).sort((a, b) => n(b.r) - n(a.r) || a.i - b.i).map((x) => x.r);
  const lead = order[0]!;
  const primary = listed ?? (n(lead) > n(plate) ? lead : plate);
  return { plate:primary, candidates:[primary, ...order.filter((r) => r !== primary)] };
}

/** One car's frame counts, added up over the captures merged into it (by the camera's number for the car). */
export function totalVotes(tallies:Readonly<Record<string, Readonly<Record<string, number>>>>):Record<string, number> {
  const total:Record<string, number> = {};
  for (const votes of Object.values(tallies)) for (const [r, n] of Object.entries(votes)) total[r] = (total[r] ?? 0) + n;
  return total;
}

/** What the officer kept at review when a capture had other readings (field test item 8). */
export interface VariantCheck {
  /** Readings offered: the capture's own first, then its variants. */
  shown:string[];
  kept:string;
  choice:'primary'|'variant'|'typed';
}

/** The variant check for a reviewed capture, or undefined when it had no other reading. */
export function variantCheck(candidates:readonly string[], plate:string):VariantCheck|undefined {
  if (candidates.length < 2) return undefined;
  return { shown:[...candidates], kept:plate, choice: plate === candidates[0] ? 'primary' : candidates.includes(plate) ? 'variant' : 'typed' };
}

interface PatrolPlugin {
  /** `zoom` is the starting zoom ratio; `presets` are the steps of the zoom button. */
  /** `torch`: the officer's torch choice this session (field test item 4); off unless they turned it on. */
  /** `state`: the patrol area's state, for the state format fix on every reading (8 Dec item 2). */
  /** `regoCheck`: what VIN opens on the "No plate read" alert (8 Dec item 4); no VIN button without it. */
  /** `hotPlates`: listed plates, each captured on its own reading even beside a look-alike just captured. */
  start(options:{mode:PatrolMode; captureMode:CaptureMode; zoom:number; presets:number[]; diagnostics:boolean; hotPlates:string[]; sos?:boolean; torch?:boolean; state?:string; regoCheck?:RegoCheck}):Promise<void>;
  /** The hot lists changed during the patrol. */
  setHotPlates(options:{plates:string[]}):Promise<void>;
  /** The red sign in force on the kerb ("CLEARWAY · until 09:30"), shown under the top bar; empty hides it. */
  setSign(options:{text:string}):Promise<void>;
  stop():Promise<void>;
  /** Pre-1.6.0 match beep; kept for older callers. */
  alert():Promise<void>;
  /**
   * 1.6.0 real-time alerts: the banner low on the screen, with the alarm sound (alarm channel, so it
   * sounds on silent) at `volume` (0–100) and vibration. The shutter is off while it is open; the
   * camera keeps reading. The answer comes back as `alertAnswer`.
   */
  showAlert(options:AlertSpec & {sound:boolean; vibrate:boolean; volume:number}):Promise<void>;
  closeAlert():Promise<void>;
  /** A brief confirmation card (valid permit tick, exempt, disability time); visual only. */
  showConfirm(options:ConfirmSpec):Promise<void>;
  /** One line at the top of the camera: the make read for a car. Replaces the last; `shown` is false while an alert or a result screen is open. */
  showMake(options:{plate:string; text:string}):Promise<{shown:boolean}>;
  /** Hide the camera screen for a result screen; the camera stays bound and stops reading. */
  hidePanel():Promise<void>;
  /** Back to the camera after a result screen: shown again and reading. */
  showPanel():Promise<void>;
  release(options:{path:string}):Promise<void>;
  /** ML Kit text lines in a JPEG data URL, in image pixels. */
  readText(options:{image:string}):Promise<{lines:TextLine[]; width:number; height:number; durationMs:number}>;
  /** The make from the logo in a JPEG data URL of the area above a plate (logoMake.ts); `why` is `hot` when the phone is too warm to read it now. */
  readLogo(options:{image:string}):Promise<LogoRead>;
  deviceStatus():Promise<DeviceStatus>;
  /** WS3 3.5: notifications and "Manage app if unused" ("on" = Android may remove permissions after months unused). */
  /** `alarmsBlockedByDnd`: Do Not Disturb is on and blocks alarms, so alerts are silent (Android 15+ will not let the app lift it). */
  permissionHealth(): Promise<{ camera: boolean; location: boolean; preciseLocation: boolean; notifications?: boolean; unusedAppRestrictions?: 'on' | 'off' | 'unavailable'; alarmsBlockedByDnd?: boolean }>;
  openAppSettings(): Promise<void>;
  openDndSettings(): Promise<void>;
  /** An in-app alarm or warning on the alarm channel at the officer's volume (0–100), with or without a patrol. */
  alarm(options:{kind:'alarm'|'warn'; volume:number; vibrate:boolean}):Promise<void>;
  addListener(event:'sighting', handler:(s:Sighting)=>void):Promise<PluginListenerHandle>;
  addListener(event:'sos', handler:()=>void):Promise<PluginListenerHandle>;
  /** The officer pressed a button on the real-time alert banner. */
  addListener(event:'alertAnswer', handler:(a:{id:string; button:ButtonId})=>void):Promise<PluginListenerHandle>;
  /** The officer pressed the torch button: what was asked for and what the camera reports. */
  addListener(event:'torch', handler:(t:{requested:boolean; on:boolean})=>void):Promise<PluginListenerHandle>;
  addListener(event:'finished', handler:()=>void):Promise<PluginListenerHandle>;
  /** A shutter capture with no plate read was answered on the "No plate read" alert; nothing was queued. */
  addListener(event:'noRead', handler:(n:{choice:NoReadChoice; state:string; at:number})=>void):Promise<PluginListenerHandle>;
  addListener(event:'variant', handler:(v:PlateVariant)=>void):Promise<PluginListenerHandle>;
  /** Phase 02b: frame counts for each reading of a captured car (see PlateVotes). */
  addListener(event:'votes', handler:(v:PlateVotes)=>void):Promise<PluginListenerHandle>;
  /** Badge text read just after a capture that had none: the make of that vehicle. */
  addListener(event:'badge', handler:(b:{plate:string; badge:string})=>void):Promise<PluginListenerHandle>;
  /** The officer settled on a new zoom; persisted so the next session starts there. */
  addListener(event:'zoom', handler:(z:{ratio:number})=>void):Promise<PluginListenerHandle>;
  addListener(event:'stats', handler:(s:PatrolStats)=>void):Promise<PluginListenerHandle>;
  /** Lens zoom range, reported once per patrol while diagnostics are on. */
  addListener(event:'camera', handler:(c:PatrolCameraInfo)=>void):Promise<PluginListenerHandle>;
  /**
   * The app left (`pause`) or came back to (`resume`) the foreground during a patrol: screen locked,
   * app switched, a call. `at` is when it happened (the WebView may only run later); `pausedMs` on a
   * resume is how long it was away. The patrol keeps the screen on, so a timeout is not a cause.
   */
  addListener(event:'lifecycle', handler:(l:PatrolLifecycleEvent)=>void):Promise<PluginListenerHandle>;
}
export const patrol = registerPlugin<PatrolPlugin>('PatrolCamera');
export const hasPatrol = () => Capacitor.isPluginAvailable('PatrolCamera');
export const frameUrlFor = (s:{path:string}) => Capacitor.convertFileSrc(s.path);
