import { patrol, hasPatrol, frameUrlFor, variantCheck, totalVotes, votedReadings, type PlateVariant, type Sighting, type TailScore } from '../../lib/patrol';
import { isNoList, NO_LIST, openTimings } from '../../lib/noList';
import { markListUsed } from '../../lib/recentLists';
import { isActiveList, policyContext } from '../../lib/listPolicy';
import { deviceTimeZone, localDateString, toLocalIso } from '../../lib/time';
import { defaultListName } from '../../lib/segmentText';
import type { PluginListenerHandle } from '@capacitor/core';
import { isPaidBy, paymentInForce, paymentLines, topUpPaidTo } from '../../lib/payment';
import { isPlaceholderList } from '../../lib/restrictionReport';
import { alertDealtWith } from '../../lib/recordSummary';
import { expiredPermitOf } from '../../lib/history';
import { serialPayment } from '../../lib/paymentQueue';
import { onPaymentRetrySaved } from '../../lib/paymentRetry';
import { buildManualCheck, emptyPayForm, paymentCheckForm, type PayForm } from '../paymentCheckForm';
import { approve, capturePlace, classifySessions, lookupCheck, paymentRefs, primarySource, timingPayment, timingPaymentFromScans, uncheckedReason, withLookup, withManual, type LookupPlace } from '../../lib/paymentLookup';
import { alertSpec, zoneTagOf, answerEffect, confirmSpec, expiredPermitNo, outrightPermit, PERMIT_RECORDED_TEXT, patrolVerdict, permitOnRecord, redSignAlertKey, sessionPermitDisplayed, sessionRedSignAlerted, signName, signUntil, timingStartedSpec, type ButtonId, type PatrolVerdict } from '../../lib/patrolAlert';
import { PatrolAlerts } from '../../lib/patrolRun';
import { canRecordAtRead, awaitingReview, evidenceGeometry, reviewed, stillToReview, updateReviewReadings, voidTimingAtRead } from '../../lib/patrolReview';
import { html, nothing, type TemplateResult } from 'lit-html';
import { createRef, ref } from 'lit-html/directives/ref.js';
import { CameraController, CameraError, fileToCanvas, type CameraCapabilities } from '../../lib/camera';
import { buildEvidence, cameraFileMeta, captureMeta, type Evidence, type PendingCapture } from '../../lib/capture';
import {
  deleteFlag,
  dismissOverstay,
  confirmSeenElsewhere,
  expireObservations,
  getActiveObservations,
  getAllActiveObservations,
  getFlag,
  getFlags,
  getAllObservations,
  putConfirmedFlag,
  putFlag,
  getAllowLists,
  getHotLists,
  getObservation,
  putHotEvent,
  getList,
  getScan,
  fillTimingMake, settleTimingMake,
  markScanReviewed,
  getScansForObservation,
  putObservation,
  saveDismissed,
  savePermitOnScan,
  saveScan,
  uid,
  getPlateWarnings,
  putKvsAndQueue,
  WARNING_KV,
} from '../../lib/db';
import { disabilityDoubles, evaluate, findPermits, flagApplies, flagCheck, isDisabilityOnlyRestriction, isNoParking, isStatutoryRestriction, kerbPermitZone, newObservation, resighting, seenElsewhere, timingLocation, zoneTag, type Decision, type HotHit, type PermitHit } from '../../lib/engine';
import { dismissalEndsAlert, applyDismissal, confirmFlag, DISABILITY_BLOCKED_TEXT, disabilityBlocked, DISMISS_LABEL, DISMISS_REASONS, dismissReasonsFor, OFFENCE_DISMISS_REASONS, offenceDismissedScan, warningBlocked, warningText, FLAG_CONFIRM_HINT, FLAG_LABEL, FLAG_MESSAGE, zoneTagText, PERMIT_SCOPE_TEXT, PX2_DISABILITY_SPACE_TEXT } from '../../lib/dismissal';
import { visitorPermitError, visitorTag } from '../../lib/visitorTag';
import { areaId, graceEnd, parseArea, PERMIT_TYPE_LABEL, permitTypesOf } from '../../lib/permit';
import { feedback, unlockAudio } from '../../lib/feedback';
import { accuracyTone, formatLatLng, geo, type GeoState } from '../../lib/geo';
import { FIX_BOUNDS, fixesAcceptable, gradeFix, type SavedFix } from '../../lib/fixQuality';
import { cropCanvas, mapCoverRect, padRect, reviewRect } from '../../lib/image';
import { onOcrStatus, recognisePlate, recogniseText, warmUpOcr, type OcrStatus, type PlateOcrResult } from '../../lib/ocr';
import { lifecycleDiag, recheckDiag } from '../../lib/patrolDiag';
import { comparePlates, isValidPlate, listedReading, normalisePlate, plateKey, PLATE_STATE_CODES, plateTokens, reviewReadings, vicSeriesFix, withOqReadings } from '../../lib/plate';
import { permitCheckEnd, permitZoneInForce, restrictionInForce } from '../../lib/restriction';
import { kerbView, sectionPlaceName, type ScanPosition, type SectionAsk } from '../../lib/kerbSection';
import { segmentPoints } from '../../lib/segmentPosition';
import { controlColour, controlLine } from '../../lib/displayText';
import { signLine } from '../kerbCard';
import { sectionMap } from '../sectionMap';
import { scanLine, scanTitle } from '../../lib/scanLine';
import { formatClock, formatCountdown, formatDateTime, formatDuration, formatIsoDate, formatMinutes, formatStamp } from '../../lib/time';
import { clampZoom, formatZoom, LONG_PRESS_MS, nextPreset, sliderRange, ZOOM_PRESETS } from '../../lib/zoom';
import { combineMakes, LiveLogo, logoArea, logoReads, makeLine, logoOnRecord, makeOnRecord, ReviewMake, textThenLogo } from '../../lib/logoMake';
import { patrolPhotos, within } from '../../lib/photoQueue';
import { hasNativeOcr, readFrameMake, recognisePlateNative } from '../../lib/nativeOcr';
import { ADDRESS_MATCH_REASON, type AddressMatch } from '../../lib/addressMatch';
import { loadMelbourneAddresses, melbourneRoadSegment, resolvePermitAddress, type MelbourneAddressIndex } from '../../lib/melbourneAddresses';
import { diagnosticsEnabled, heartbeat, logDiag, statsProblems } from '../../lib/diagnostics';
import { captureTraceEnabled, frameGapWatch, stageTrace, traceEvent, traceRecorder, type HeldBecause } from '../../lib/captureTrace';
import { logAudit } from '../../lib/audit';
import { tooEarlyEvent, tooEarlyRemainingMs, tooEarlyTitle } from '../../lib/tooEarly';
import { timingsAtShutter } from '../../lib/timingLife';
import { carLink, dedupSighting, mergeReadState, distanceM, sameCarRecord, sessionDismissed, typedMerge, type DedupCandidate, type PatrolRecord } from '../../lib/sightingDedup';
import type { AllowList, DismissReason, GeoFix, HotList, HotListEvent, LookalikeLink, PaymentCheck, PaymentLookup, PaymentSource, PermitZoneList, FlagPermit, PlateFlag, TimedRestriction, VehicleDetails, PlateWarning } from '../../lib/types';
import { signHours } from '../../lib/displayText';
import { issueLockedMs, issueOpensAt, offenceChipText, offenceFor, PAID_TO_GRACE_MINUTES, permitZoneOffer, type OffenceOffer, allowanceEnd, paidBeyondAllowance } from '../../lib/offence';
import { CONFIRMED_LABEL, HOT_DISMISS_LABEL, responseLabel } from '../../lib/hotlist';
import { currentOfficer, openHotAlert, raiseCode1, respond } from '../../lib/safety';
import { host, officerNumber } from '../../lib/host';
import { canonicalOption, COLOURS, describeVehicle, EMPTY_VEHICLE, handoffVehicleFrom, hasVehicle, VEHICLE_MAKES, type FromScanKey } from '../../lib/vehicle';
import { comboField } from '../comboField';
import { areaStateOf, confirmedVehicle, inheritFrom, makeForPlate, makeSourceLabel, makeFromText, readForPlate, resolveState, sightingVehicle, vehicleColour, vehicleRead, withReadMake, type MakeSource, type StateSource } from '../../lib/vehicleRead';
import { infringementHandoffSheet } from '../infringementHandoffSheet';
import { positionCheckSheet } from '../positionCheckSheet';
import { applyInfringementResult, applyPermitZoneResult, notAttached, buildHandoff, buildPermitZoneHandoff, openPermitSighting, canIssueInfringement, formatInfringementNumber, needsPositionCheck } from '../../lib/infringement';
import { fieldPermitBlockedBy, fieldPermitError, fieldPermitFlag, fieldPermitList, readPermitText } from '../../lib/fieldPermit';
import { applyPermitRead, editFieldPermit, emptyFieldPermitForm, fieldPermitSheet, type FieldPermitForm, type FieldPermitPreview } from '../fieldPermitSheet';
import { officerConfirmable, permitToSave, permitZoneDismissal } from '../../lib/permitZoneCheck';
import { addEvidencePhoto } from '../../lib/evidencePhotos';
import { resizeCanvas } from '../../lib/image';
import { assertHostAcceptsHandoff } from '../../lib/handoffContract';
import { backendState, isConfigured as backendConfigured, onBackendChange, paymentSessions, queueEvidence } from '../../lib/backend';
import { firstLookalike, hotLookalikes, logChoice, permitLookalikes, sameVehicleLink, type HotLookalike, type PermitLookalike } from '../../lib/lookalike';
import {
  RISK_LEVEL_LABELS,
  RISK_TAG_LABELS,
  type Observation,
  type PlateList,
  type ScanOutcome,
  type ScanRecord,
  type TimedList,
} from '../../lib/types';
import type { App, View } from '../app';
import {
  banner,
  decisionSheet,
  header,
  icon,
  nearMatchSheet,
  plateBadge,
  riskPill,
  spinner,
  STATUS,
  statusPill,
  TONE_PANEL,
  TONE_PILL,
  TONE_TEXT,
  UrlBag,
  type StatusKind,
} from '../components';
import { evidenceViewer } from '../evidenceViewer';
import { clearsThreshold, doubtfulRead, PERMIT_CONFIDENCE_FLOOR, readConfidence, type ReadConfidence } from '../../lib/reviewConfidence';
import { isEmptyManualCapture, noReadEvent, regoCheckFor } from '../../lib/regoCheck';
import { showSoftKeyboard } from '../../lib/softKeyboard';

type Phase = 'starting' | 'live' | 'processing' | 'confirm' | 'saving' | 'result' | 'no_camera';

interface Comparison {
  observation: Observation;
  first: ScanRecord;
  current: ScanRecord;
  elapsedMs: number;
  remainingMs: number;
  overstay: boolean;
}

interface ResultState {
  plate: string;
  decision: Decision;
  hotHits: HotHit[];
  comparison: Comparison | null;
  saved: ScanRecord | null;
  possibleFirsts: Map<string, ScanRecord>;
  /** Set once the officer dismissed this scan's overstay alert. */
  dismissedReason?: DismissReason;
  /** The tag left by "Visitor permit displayed"; its permit's expiry can be added. */
  visitor?: PlateFlag;
  /** hot_sighting record per hot-list entry hit (WF-S29: the acknowledgement references it). */
  hotScanIds?: Record<string, string>;
  /** Hot-list acknowledgements for this scan; Next scan stays disabled until present (29a.5). */
  hotAcks?: HotListEvent[];
  /** The timing after a first-scan payment check (WF-S30), for the 702 offer. */
  observation?: Observation;
  /** Running timings of this plate on other lists, closed by this scan (WF-S27 27h). */
  /**
   * The plate's running timings on another segment, shown as "Seen elsewhere" (field test
   * 2026-12-07 1.1); they stay open until the officer confirms (1.2).
   */
  elsewhere?: { id: string; listName: string; segment: string; startedAt: number }[];
  /** The officer confirmed: the timings above are closed (and a held timing here started). */
  elsewhereConfirmed?: boolean;
  /** A payment waiver accepted while the timing here is held; applied when it starts. */
  heldWaiver?: Observation['paymentWaived'];
}



const SOURCE_LABEL: Record<PaymentSource, string> = { easypark: 'EasyPark', paystay: 'PayStay', meter: 'Meter', ticket: 'Ticket', other: 'Other' };

/** A capture's GPS fix as stored on hot-list events and payment checks. */
function fixOf(loc: GeoFix | null | undefined): { lat: number; lng: number; accuracyM: number } | null {
  return loc ? { lat: loc.latitude, lng: loc.longitude, accuracyM: loc.accuracy } : null;
}

/** Whether the hands-free patrol camera runs now: only then is the 15-minute idle lock held off (D51). */
let patrolCameraRunning = false;
export const patrolRunning = (): boolean => patrolCameraRunning;

export function scanView(params: Record<string, string>, app: App): View {
  const listId = params.id ?? '';
  /** Owner 24/12/2026: a run started with no list, check only (src/lib/noList.ts). */
  const noList = isNoList(listId);
  const findList = async (): Promise<PlateList | undefined> => (noList ? NO_LIST : getList(listId));
  /** Back to where the run was started: the map, the overview, or the list. */
  const leave = () => {
    app.back(location.hash.endsWith('?from=map') ? '/map' : noList || location.hash.endsWith('?from=home') ? '/' : `/list/${listId}`);
  };
  /** Owner 31/12/2026: Back never drops an unsaved scan without asking. */
  const askDiscard = async (): Promise<boolean> => {
    const was = phase;
    return (await app.confirm({
      title: 'Discard this scan?',
      body: fromPatrol ? 'It moves to Dismissed captures.' : 'It has not been saved.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep',
      danger: true,
    })) && !disposed && phase === was;
  };
  /** Manual entry with nothing typed yet: there is nothing to lose. */
  const nothingTyped = () => phase !== 'processing' && !fromPatrol && !!manualChain && !normalisePlate(plateInput);
  const leaveCapture = async () => {
    const processing = phase === 'processing';
    if (nothingTyped()) return resetToLive();
    if (!(await askDiscard())) return;
    if (processing) leave();
    else if (fromPatrol) await dismiss();
    else resetToLive();
  };
  /** A notification opens another page: the same question, and a hot-list alert is answered first. */
  const mayLeave = async (): Promise<boolean> => {
    if (phase === 'saving' || (phase === 'result' && result && mustAcknowledge(result))) return false;
    if ((phase !== 'confirm' && phase !== 'processing') || nothingTyped()) return true;
    if (!(await askDiscard())) return false;
    if (!fromPatrol) return true;
    await dismiss();
    return !confirmError;
  };
  /**
   * Owner 31/12/2026: an alert left without being issued or dismissed waits behind the bell, and
   * opens its record. Read again from the store: it may just have been settled.
   */
  const noteUndealt = () => {
    const scan = result?.saved;
    const offer = scan ? currentOffer() : null;
    if (!scan || !offer) return;
    void getScan(scan.id).then((now) => {
      if (now && !alertDealtWith(now)) app.toast(`${now.plate} · ${offer.code} not issued or dismissed.`, 'info', { to: `/record/${now.id}`, key: `alert:${now.id}` });
    }).catch(() => undefined);
  };
  const camera = new CameraController();
  const videoRef = createRef<HTMLVideoElement>();
  const guideRef = createRef<HTMLDivElement>();
  const fileRef = createRef<HTMLInputElement>();
  const plateInputRef = createRef<HTMLInputElement>();
  const urls = new UrlBag();

  let list: PlateList | null = null;
  /** The list this run captures against. `list` is a reviewed plate's own list while its result is open. */
  let runList: PlateList | null = null;
  let melbourneAddresses: MelbourneAddressIndex | null = null;
  let phase: Phase = 'starting';
  let cameraMessage = '';
  let caps: CameraCapabilities = { torch: false, zoom: null };
  /**
   * Field test item 4: the officer's torch choice for this scan session. Off when the session
   * starts, re-applied when the camera restarts (after a review, after patrol), never automatic.
   */
  let torchWanted = false;
  const toggleTorch = async () => {
    const requested = !camera.torchOn;
    const on = await camera.setTorch(requested);
    torchWanted = on;
    void logDiag('torch', { surface: 'default', requested, on });
    app.update();
  };
  let zoomSliderOpen = false;
  let pressTimer: number | undefined;
  let longPressed = false;
  let geoState: GeoState = { status: 'idle' };
  let pending: PendingCapture | null = null;
  let cropUrl = '';
  let frameUrl = '';
  // Field test 15/12/2026: the officer opens the whole captured frame to confirm a plate.
  const viewer = evidenceViewer(() => app.update());
  let fullUrl = '';
  let fullFor: HTMLCanvasElement | null = null;
  const dropFullFrame = () => {
    if (fullUrl) URL.revokeObjectURL(fullUrl);
    fullUrl = '';
    fullFor = null;
  };
  /** Open the whole frame of the capture under review (the photo itself for a camera-app capture). */
  const openFullFrame = async (description: string) => {
    if (frameUrl) {
      viewer.open(frameUrl, description);
      return;
    }
    const frame = pending?.frame;
    if (!frame) return;
    if (fullFor !== frame) {
      dropFullFrame();
      const blob = await new Promise<Blob | null>((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.92));
      if (!blob || pending?.frame !== frame) return;
      fullUrl = URL.createObjectURL(blob);
      fullFor = frame;
    }
    viewer.open(fullUrl, description);
    void logDiag('full_frame_opened', { width: frame.width, height: frame.height });
  };
  /** A capture image the officer can tap to see the whole photo, zoom and turn it. */
  const viewable = (image: TemplateResult, open: () => void, testId = 'open-full-frame') => html`<button type="button"
      class="group relative block w-full cursor-zoom-in rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2"
      data-testid=${testId} aria-label="Open full photo" @click=${open}>
      ${image}
      <span class="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white">${icon('search', 'h-3.5 w-3.5')} Full photo</span>
    </button>`;
  let ocr: PlateOcrResult | null = null;
  let ocrStatus: OcrStatus | null = null;
  let ocrError = '';
  let plateInput = '';
  let captureId: string | undefined;
  let captureList: PlateList | undefined;
  let corrections: NonNullable<ScanRecord['plateCorrections']> = [];
  const logPlateCorrection = (to: string) => {
    const from = corrections.at(-1)?.to ?? normalisePlate(ocr?.plate ?? '');
    if (from && to && from !== to) corrections.push({ from, to, at: Date.now() });
  };
  const captureContext = (selected: PlateList | null, at: number, position: ScanPosition): Partial<PendingCapture['meta']> => {
    if (selected?.type === 'permit_zone')
      return { permitZone: { councilCode: selected.councilCode, rpa: selected.rpa, segment: structuredClone(selected.segment),
        ...(selected.schedule?.length ? { schedule: structuredClone(selected.schedule) } : {}),
        ...(selected.acceptedAreas?.length ? { acceptedAreas: [...selected.acceptedAreas] } : {}) } };
    if (selected?.type !== 'timed') return {};
    // Where the scan was taken decides which signs apply; near a section's end, not before the officer says.
    const view = kerbView(selected, at, position);
    const restriction = view.ask ? undefined : restrictionInForce(view.list, at)?.restriction;
    // No time limit in force and the kerb is a permit zone now: the scan is a permit check.
    const zone = !restriction && !view.ask && permitZoneInForce(view.list, at) ? kerbPermitZone(selected) : null;
    return {
      ...(zone ? { permitZone: { councilCode: zone.councilCode, rpa: zone.rpa, segment: structuredClone(selected.segment),
        ...(zone.acceptedAreas?.length ? { acceptedAreas: [...zone.acceptedAreas] } : {}),
        endsAt: permitCheckEnd(view.list, at) } } : {}),
      timingLocation: timingLocation(selected),
      segment: structuredClone(selected.segment),
      restriction: restriction ? structuredClone(restriction) : null,
      payment: restriction && !restriction.redSign && (restriction.paymentOnly || restriction.paidBy || !view.list.restrictions.some((entry) => entry.paidBy))
        ? paymentInForce(view.list, restriction)
        : undefined,
      section: view.decided,
    };
  };
  let result: ResultState | null = null;
  /** Timing starts on its own (Multi patrol captures); otherwise the officer chooses Proceed. */
  let autoTiming = false;
  /** The scan whose red-sign pop-up the officer has answered or closed (owner 27/12/2026). */
  let redSignClosed: string | null = null;
  /** "Dismiss offence alert" reasons sheet open. */
  let dismissOpen = false;
  /** Payment check form (WF-S30 30a) and top-up form (30e.4). */
  let payForm: PayForm = emptyPayForm();
  /** WF-S30 rev B: the scan whose automatic lookup is running; manual check form opened (30g). */
  let lookupFor: string | null = null;
  let manualOpen = false;
  let topUp: { open: boolean; paidTo: string; endsTomorrow: boolean; error: string } = { open: false, paidTo: '', endsTomorrow: false, error: '' };
  /** Owner 15/12/2026: adding the permit displayed in the vehicle (permit zone, none on record). */
  let permitForm: FieldPermitForm | null = null;
  /** The visitor permit's expiry and number, being entered for this scan. */
  let visitorForm: { scanId: string; number: string; expires: string; error: string } | null = null;
  /** Field report 22/12/2026: the permit form opened from "Physical RPA displayed" to dismiss the 728 flag. */
  let permitFormDismiss: 'rpa_displayed' | null = null;
  /** Issue infringement hand-off sheet (WF-S31 31a), with the vehicle details and second plate entry. */
  let handoffOffer: OffenceOffer | null = null;
  /** 1.4: "Same position? (tyre/valve)" asked for this offer before the hand-off. */
  let positionAsk: OffenceOffer | null = null;
  let handoffVehicle: VehicleDetails = { ...EMPTY_VEHICLE };
  /** 8 Dec item 3: the re-sighting's make and colour as edited, not yet confirmed. */
  let vehicleDraft: { scanId: string; make: string; colour: string } | null = null;
  let plateSecond = '';
  /** Hand-off fields pre-filled from the scan's own read (not a registered entry): the officer checks them. */
  let handoffFromScan: FromScanKey[] = [];
  /** Paint colour read once per capture (makeRecord can run more than once for one capture). */
  const paintColour = new WeakMap<PendingCapture, string>();
  let evidence: Evidence | null = null;
  let clock: number | undefined;
  let unsubGeo: (() => void) | null = null;
  let unsubOcr: (() => void) | null = null;
  let disposed = false;

  const settings = () => app.settings;

  /* ─────────────────────────── Diagnostics ─────────────────────────── */

  const fixInfo = (fix: GeoFix | null, at: number) =>
    fix ? { accuracy: Math.round(fix.accuracy * 10) / 10, ageMs: at - fix.timestamp, speed: fix.speed, grade: gradeFix(fix, at).grade } : null;

  const deviceStatus = async (): Promise<Record<string, unknown>> => {
    try {
      if (hasPatrol()) return { ...(await patrol.deviceStatus()) };
      const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
      const b = await nav.getBattery?.();
      return b ? { battery: Math.round(b.level * 100), charging: b.charging } : {};
    } catch {
      return {};
    }
  };

  /** Every 30 s while the camera is live (item 9): battery, heat and the current GPS fix. */
  let sampler: number | undefined;
  const sample = async () => {
    if (!diagnosticsEnabled()) return;
    const fix = geoState.status === 'fix' ? geoState.fix : null;
    await logDiag('sample', {
      surface: nativeActive ? 'patrol' : 'default',
      phase,
      geo: geoState.status,
      fix: fixInfo(fix, Date.now()),
      ...(await deviceStatus()),
    });
  };
  const sampleBeat = heartbeat(sample);

  /* ───────────────────────────── Camera ───────────────────────────── */

  /**
   * PR 158 review: an officer's one-day list opened after its day (browser Back, an old link). Plates
   * already saved are still reviewed; no new capture is taken, and the scanner closes after the review.
   */
  let reviewOnly = false;
  const closeExpired = (): boolean => {
    if (!reviewOnly || disposed) return reviewOnly;
    app.toast('That list was for one day only.', 'warn');
    app.navigate('/', true);
    return true;
  };

  const startCamera = async () => {
    if (closeExpired()) return;
    const video = videoRef.value;
    if (!video) return;
    phase = 'starting';
    app.update();
    try {
      caps = await camera.start(video);
      if (disposed) {
        await camera.stop();
        return;
      }
      if (caps.zoom) await camera.setZoom(clampZoom(settings().cameraZoom, caps.zoom));
      if (torchWanted && caps.torch) await camera.setTorch(true);
      phase = 'live';
      void logDiag('camera_start', {
        surface: 'default',
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        zoomRange: caps.zoom,
        zoom: camera.zoom,
        // State, not capability: the capability was logged here as `torch` before field test item 4.
        torch: camera.torchOn,
        torchAvailable: caps.torch,
      });
    } catch (e) {
      phase = 'no_camera';
      cameraMessage =
        e instanceof CameraError && e.reason === 'denied'
          ? 'Camera permission was denied. Allow camera access in your browser/app settings, or use the device camera below.'
          : (e as Error).message;
    }
    app.update();
  };

  let suggestions: string[] = [];
  let dismissed = '';
  /* Look-alikes (WF-S28), per capture. Every candidate shown and the officer's choice is logged
     on each record the capture produces (OQ28-7). */
  let lookalikes: LookalikeLink[] = [];
  /** Hot-list entries the officer confirmed as this vehicle / decided are not. */
  const hotConfirmed = new Set<string>();
  const hotDeclined = new Set<string>();
  /** Safety pop-ups already opened for this capture: entry id → the answer and the evidence scan id. */
  const hotAlerted = new Map<string, { answered: Promise<HotListEvent[]>; scanId: string }>();
  /** Permit look-alike decided for this capture (plate confirmed or not a match). */
  let permitDecided = false;
  /** Field test 2026-12-08 1.2: the too-early prompt open (time left), and Record anyway chosen. */
  let tooEarlyPrompt: { plate: string; remainingMs: number } | null = null;
  let tooEarlyRecord = false;
  /** The officer's answers for this capture: inside (true) or outside a section of the kerb. */
  let sectionAnswers: Record<string, boolean> = {};
  let sectionPrompt: SectionAsk | null = null;
  const resultMap = sectionMap(() => app.update());
  /** Open look-alike prompt before anything is recorded: hot list first, then permit. */
  let lookalikePrompt: { kind: 'hot'; items: HotLookalike[] } | { kind: 'permit'; items: PermitLookalike[] } | null = null;
  /** Plates held, for the confirm-screen hint (28a); loaded once per capture. */
  let hintSources: { hotLists: HotList[]; allowLists: AllowList[]; observations: Observation[] } | null = null;
  let hintLoading = false;
  let editing = false;
  /** Blocking problem on the confirm screen: a persistent banner, not a toast (assessment D6). */
  let confirmError: { title: string; body?: string; field?: 'plate' } | null = null;
  const listeners: PluginListenerHandle[] = [];
  /** Patrol captures awaiting review; `variants` are other readings of the same plate seen after it. */
  /** `photo`: brought back after the app was closed (owner 13/12/2026): reviewed from the saved evidence photo, no native frame. */
  type Queued = {s:Sighting; meta:PendingCapture['meta']; list: PlateList; variants:string[]; variantFrames:Required<PlateVariant>[]; votes?:Record<string, number>; /** `votes` by the camera's number for the car: one car can be counted more than once. */ tallies?:Record<string, Record<string, number>>; /** Other plates merged in as this car. */ plates?:string[]; /** Plates merged in on a doubtful reading: their later readings belong here, their counts never do. */ aliases?:string[]; tails?:TailScore[]; badge?:string; lastAt?:number; lastLocation?:GeoFix|null; rt?:Rt; photo?:{image:Blob; frameHeight:number}};
  /** 1.6.0 (owner 12/12/2026): a timing started at the read (Q4), shown or voided at review. */
  type AutoTiming = SavedFix & { scanId: string; observationId: string; plate: string; decision: Extract<Decision, { kind: 'timed_new' }> };
  /** What the real-time check found for a capture, and what the officer did on the banner. */
  type Rt = {
    verdict?: PatrolVerdict;
    hotHits?: HotHit[];
    /** One brief line shown at review: what the read showed or the officer chose on the banner. */
    note?: string;
    /** Q3: no payment answer within 5 s, so no 702 at the read. */
    paymentOffline?: boolean;
    auto?: AutoTiming;
    /**
     * Owner 15/12/2026: a valid permit that applies here was recorded at the read; nothing to review.
     * `byAddress`: recorded because the position matched the permit's registered address.
     */
    permit?: SavedFix & { scanId: string; plate: string };
    /** A sighting saved from the banner's answer: the car has left the queue, its logo may still be read. */
    keptScanId?: string;
    /** The logo read made on patrol. */
    logo?: LiveLogo;
    /** The make last shown on the camera for this car: not shown twice. */
    makeShown?: string;
    /** Hot-list hits reported when the banner opened, with the officer's answer (never asked twice). */
    hot?: { entryId: string; answered: Promise<HotListEvent[]>; scanId: string }[];
  };
  const queue: Queued[] = [];
  const asCandidate = (q: Queued): DedupCandidate => ({plate:q.s.plate, at:q.s.at, manual:!!q.s.manual, location:q.meta.location ?? null, lastAt:q.lastAt, lastLocation:q.lastLocation,
    doubtful:doubtfulRead({ plate: q.s.plate, raw: q.s.raw, state: q.s.state, stateSource: q.s.stateSource })});
  /** Hot-list plates while patrolling: never merged into another car by the 2.1 link (2 edits). */
  let patrolHot = new Set<string>();
  const isHot = (plate: string) => patrolHot.has(plateKey(plate));
  /** Plates on a hot list now: a listed reading keeps its leading character (reviewReadings). */
  const listedPlates = async () => {
    const hot = new Set((await getHotLists().catch(() => [] as HotList[])).flatMap((l) => l.entries).map((e) => plateKey(e.plate)));
    return (plate: string) => hot.has(plateKey(plate)) || isHot(plate);
  };
  /** The patrol capture under review (2.2), and the records made from this patrol's captures. */
  let reviewing: Queued | null = null;
  const patrolRecords: PatrolRecord[] = [];
  // Field test 15/12/2026: captures accepted without a review screen this run, and those whose
  // reason for review is already logged.
  let autoAccepted = 0;
  /** Owner 15/12/2026: official warnings on record for each plate shown on a result (plate key → warnings). */
  const plateWarnings = new Map<string, PlateWarning[] | 'loading'>();
  const priorWarnings = (r: ResultState): PlateWarning[] => {
    const key = plateKey(r.plate);
    const got = plateWarnings.get(key);
    if (got === undefined) {
      plateWarnings.set(key, 'loading');
      void getPlateWarnings(key).then((w) => { plateWarnings.set(key, w); app.update(); }, () => plateWarnings.delete(key));
      return [];
    }
    return got === 'loading' ? [] : got.filter((w) => w.scanId !== r.saved?.id);
  };
  const warningsNote = (r: ResultState): TemplateResult | typeof nothing => {
    const ws = priorWarnings(r);
    if (!ws.length) return nothing;
    return banner('alert', ws.length === 1 ? 'Previous official warning' : `${ws.length} previous official warnings`,
      ws.slice(-3).map((w) => warningText(w, (ms) => formatIsoDate(localDateString(ms)))).join(' · '), 'prior-warnings');
  };
  /**
   * Field test 15/12/2026 ("3 screens for each review"): in the end-of-run review a result that needs
   * nothing from the officer moves on to the next plate by itself after ADVANCE_MS, unless they stay.
   */
  let advance: { scanId: string; due: number; timer: number } | null = null;
  const ADVANCE_MS = 2500;
  const advanceStayed = new Set<string>();
  /**
   * Field test 18/12/2026 ("4 screens to end one entry and start the next"): after a manual entry
   * (Manual button, or typed without a camera) the result leads straight to the next manual entry,
   * by itself when it needs nothing (same rule as the review above), else on one tap.
   */
  let manualChain: 'photo' | 'typed' | null = null;
  let manualCount = 0;
  const autoReviewLogged = new WeakSet<Queued>();
  const persistReadings = (item: Queued) => {
    const id = item.rt?.auto?.scanId ?? item.rt?.permit?.scanId;
    if (id && (item.variants.length || item.votes)) {
      void updateReviewReadings(id, item.variants, item.votes).catch(() => app.toast('Frame votes could not be saved.', 'error'));
    }
  };
  /**
   * A make read after its sighting was saved at the read: fill the blank on the saved record (and its
   * timing's sightings). Optional work: a record since issued, corrected or removed is left alone.
   */
  const savedAtRead = (item: Queued) => item.rt?.auto?.scanId ?? item.rt?.permit?.scanId ?? item.rt?.keptScanId;
  /**
   * The record is of this plate. A shutter capture that takes a car's place can read another plate than
   * the record made from the first photo: no make goes on that record, and the car shows as not saved yet.
   */
  const hasOwnRecord = (item: Queued) => {
    const record = item.rt?.auto ?? item.rt?.permit;
    return record ? record.plate === item.s.plate : !!item.rt?.keptScanId;
  };
  /** `showBy`: after this the make is saved without a line on the camera. */
  const saveLateMake = async (item: Queued, make: string, source: 'badge' | 'photo' | 'logo', showBy = Infinity) => {
    const scanId = savedAtRead(item);
    if (!scanId || !make) return;
    try {
      const saved = source === 'logo' ? await fillTimingMake(scanId, item.s.plate, make, 'logo') : await settleTimingMake(scanId, item.s.plate, make);
      if (!saved) return;
      void logDiag('late_make', { plate: item.s.plate, scanId, make, source });
      if (Date.now() < showBy) showSavedMake(item, make, source === 'logo' ? 'logo' : undefined);
    } catch { /* the officer can still choose the make */ }
  };
  /** The queue entry a car is in now: another capture of it can have taken this one's place, with a badge of its own. */
  const queuedCar = (item: Queued) => queue.find((q) => q === item || (!!q.rt && (q.rt === item.rt || (!!q.rt.logo && q.rt.logo === item.rt?.logo))));
  /** One line on the camera, for a car of this patrol only (a hot phone can end an earlier one's read late). */
  const showMakeOnPatrol = (item: Queued, make: string, source?: 'logo') => {
    const car = queuedCar(item);
    const rt = car?.rt;
    if (!nativeActive || !car || rt?.makeShown === make) return;
    if (rt) rt.makeShown = make;
    void patrol.showMake(makeLine(car.s.plate, make, source)).catch(() => ({ shown: false })).then(({ shown }) => {
      if (shown) void logDiag('make_shown', { plate: car.s.plate, make, source: source ?? 'badge' });
      // Behind an alert or a result screen: not seen, so it may still show later.
      else if (rt?.makeShown === make) delete rt.makeShown;
    });
  };
  /** A car with no record yet: what its badge and logo give so far, nothing when they differ. Saved at review. */
  const showUnsavedMake = (item: Queued) => {
    const car = queuedCar(item);
    if (!car || hasOwnRecord(car)) return;
    const { make, makeSource } = combineMakes(makeFromText(car.badge ?? ''), car.rt?.logo?.known(car.s.path) ?? '');
    if (make) showMakeOnPatrol(car, make, makeSource === 'logo' ? 'logo' : undefined);
  };
  /** A make just put on `item`'s record. Its car may since have another plate, with a badge that differs. */
  const showSavedMake = (item: Queued, make: string, source?: 'logo') => {
    const car = queuedCar(item);
    if (car && !hasOwnRecord(car)) showUnsavedMake(car);
    else showMakeOnPatrol(item, make, source);
  };
  /** A logo read this long after its car (a hot phone) is not shown: the officer has walked on. */
  const MAKE_LINE_MS = 15_000;
  /**
   * Owner 28/12/2026: the make shows for every car read on patrol, also with no list or where nothing
   * is saved until review. After the plate's own check and alert; nothing is saved here.
   */
  const readUnsavedMake = async (read: Queued) => {
    // Another capture of the same car can have taken its place.
    const item = queue.find((q) => q === read || (!!q.rt && q.rt === read.rt));
    if (!nativeActive || !item?.rt || item.rt.logo || savedAtRead(item)) return;
    const rt = item.rt;
    showUnsavedMake(item);
    if (!hasNativeOcr() || !settings().logoReader) return;
    const live = rt.logo = new LiveLogo(item.s.path);
    const drop = () => { live.end(null); if (rt.logo === live) delete rt.logo; };
    let area: string | null = null;
    try {
      const response = await fetch(frameUrlFor(item.s));
      if (response.ok) area = logoArea(await fileToCanvas(await response.blob()), item.s);
    } catch { /* read at review */ }
    if (!area) return drop();
    const showBy = Date.now() + MAKE_LINE_MS;
    logoReads.add(live.job = { plate: item.s.plate, area, text: makeFromText(item.badge ?? ''), done: (_make, _source, logo) => {
      live.end(logo);
      if (!logo || live.handedOver) return;
      const car = queuedCar(item) ?? item;
      if (!hasOwnRecord(car)) { if (Date.now() < showBy) showUnsavedMake(car); }
      // Saved meanwhile, from the banner's answer. A badge read on patrol is on that record already.
      else if (!makeFromText(car.badge ?? '')) void saveLateMake(car, logo, 'logo', showBy);
    } });
  };
  /**
   * A record saved at the read: its make goes on the camera, and with the logo reader on its logo is
   * read now, on the reader's own background thread (owner 28/12/2026: seen while still on patrol).
   */
  const readLogoOnPatrol = (item: Queued, frame: HTMLCanvasElement) => {
    const badge = makeFromText(item.badge ?? '');
    if (badge) showSavedMake(item, badge);
    const area = hasNativeOcr() && settings().logoReader ? logoArea(frame, item.s) : null;
    if (!area) return;
    const live = item.rt!.logo = new LiveLogo(item.s.path);
    const showBy = Date.now() + MAKE_LINE_MS;
    logoReads.add(live.job = { plate: item.s.plate, area, text: badge, done: (make, source, logo) => {
      live.end(logo);
      // A badge read on patrol is on the record already: its logo is read for the log only.
      if (!badge && !live.handedOver) void saveLateMake(item, make, source === 'logo' ? 'logo' : 'photo', showBy);
    } });
  };
  /** Text and logo read for a record saved at the read: `make` is what they give together, '' when they disagree. */
  const settleMakeAtRead = async (item: Queued, make: string) => {
    const scanId = item.rt?.auto?.scanId ?? item.rt?.permit?.scanId;
    if (!scanId) return;
    try {
      if (!await settleTimingMake(scanId, item.s.plate, make)) return;
      void logDiag('late_make', { plate: item.s.plate, scanId, make, source: 'photo' });
      // The result on screen holds its own copy of the record.
      const fresh = result?.saved?.id === scanId ? await getScan(scanId) : undefined;
      if (fresh && !disposed && result?.saved?.id === scanId) {
        result = withSaved(result, fresh, undefined);
        app.update();
      }
    } catch { /* the officer can still choose the make */ }
  };
  /**
   * The logo of a photo not read on patrol, in review or accepted without it: what the car's read still
   * running gives, else this photo's own (`area`, null when it has none).
   */
  const logoAfterPatrol = (item: Queued, area: string | null, text: string, done: (make: string, source?: 'logo' | 'unclear') => void) => {
    const readNow = () => {
      if (area) logoReads.add({ plate: item.s.plate, area, text, done });
      else done(text);
    };
    const live = item.rt?.logo;
    live?.handOver();
    // Still being read since the patrol: its answer is used, and this photo is read only when it gave none.
    const waits = live?.whenRead(item.s.path, (logo) => {
      if (logo === null) return readNow();
      const both = combineMakes(text, logo);
      done(both.make, both.makeSource);
    });
    if (!waits) readNow();
    // A hot phone holds back a read without text: with it, the make is there at once.
    else if (live?.job) logoReads.withText(live.job, text);
  };
  /** The logo read of the capture open in review, or null when its logo is not read. */
  let logoRead: ReviewMake | null = null;
  const readLogoInReview = async (item: Queued, frame: HTMLCanvasElement, text: string) => {
    logoRead = null;
    const scanId = item.rt?.auto?.scanId ?? item.rt?.permit?.scanId;
    const saved = scanId ? await getScan(scanId).catch(() => undefined) : undefined;
    const kept = makeOnRecord(saved, makeFromText(item.badge ?? ''));
    if (kept) {
      logoRead = new ReviewMake(async () => undefined);
      return logoRead.end(kept.make, kept.source);
    }
    // Read on patrol already: not read twice.
    const known = logoOnRecord(saved, item.s.plate, item.rt?.logo, item.s.path);
    const area = known === null && hasNativeOcr() && settings().logoReader ? logoArea(frame, item.s) : null;
    if (known === null && !area && !item.rt?.logo?.pending) return;
    const mine = new ReviewMake(async (id, plate, make, source) => {
      const own = readForPlate({ make, source }, item.s.plate, plate);
      if (!own.make && !own.source) return;
      await fillTimingMake(id, plate, own.make, own.source);
      // The result on screen holds its own copy of the record.
      if (!disposed && result?.saved?.id === id) {
        result = withSaved(result, withReadMake(result.saved, own.make, own.source), undefined);
        app.update();
      }
    });
    logoRead = mine;
    const end = async (make: string, source?: 'logo' | 'unclear') => {
      mine.end(make, source);
      if (text) await settleMakeAtRead(item, make);
      // Not while the capture is still opening: it draws itself, and there may be no result to draw yet.
      if (!disposed && logoRead === mine && phase === 'confirm' && reviewing === item) app.update();
    };
    if (known !== null) {
      const both = combineMakes(text, known);
      return end(both.make, both.makeSource);
    }
    logoAfterPatrol(item, area, text, (make, source) => void end(make, source));
  };
  /** The make read for the capture in review, for the record `id` of `plate`; none when it is another car's plate. */
  const reviewMake = (id: string, plate: string): { make: string; source?: MakeSource } => {
    return readForPlate(logoRead ? logoRead.forRecord(id, plate) : { make: ocr?.make ?? '' }, ocr?.plate ?? '', plate);
  };
  /** Opening a capture waits this long for its make: optional, so it never holds the officer up (review PW07). */
  const MAKE_WAIT_MS = 3_000;
  /**
   * A read accepted without review never opens in review, where the photo is read for a badge: read it
   * here in the background, one photo at a time, then release the frame (src/lib/photoQueue.ts).
   */
  const readMakeThenRelease = (item: Queued) => patrolPhotos.add({
    read: async () => {
      const badge = makeFromText(item.badge ?? ''), logo = settings().logoReader;
      if (!hasNativeOcr() || (badge && (!logo || (item.rt?.logo?.known(item.s.path) ?? null) !== null))) return;
      const response = await fetch(frameUrlFor(item.s));
      if (!response.ok) return;
      const frame = await fileToCanvas(await response.blob());
      const { text, known } = await textThenLogo(item.rt?.logo, item.s.path, async () => badge || readFrameMake(frame, item.s));
      // Its logo was read on patrol: only the text is new.
      if (known !== null) return void (text && !badge && await settleMakeAtRead(item, combineMakes(text, known).make));
      const area = logo ? logoArea(frame, item.s) : null;
      // A badge read on patrol is on the record already: its logo is read for the log only.
      logoAfterPatrol(item, area, text, (make, source) => {
        if (badge) return;
        void (source === 'unclear' ? settleMakeAtRead(item, '') : saveLateMake(item, make, source ?? 'photo'));
      });
    },
    release: () => void patrol.release({path:item.s.path}),
  });
  /**
   * Capture workplan M0 (test builds only, src/lib/captureTrace.ts): a trace ID per capture, the
   * time the sighting reached this view, and captures whose decision is already traced. No plates.
   */
  const traces = traceRecorder<Queued>();
  const gapWatch = frameGapWatch();
  const traceDecision = (q: Queued, accepted: boolean, held: HeldBecause | null, c: ReadConfidence, gate: number, kind: 'timing' | 'permit' | 'none') => {
    if (!captureTraceEnabled(settings().diagnostics)) return;
    const t = traces.take(q);
    if (!t) return;
    const fix = gradeFix(q.meta.location, q.meta.capturedAt);
    void logDiag('capture_trace', { ...traceEvent(
      stageTrace({ traceId: t.traceId, mode: t.mode, manual: q.s.manual, plate: q.s.plate, raw: q.s.raw,
        at: q.s.at, receivedAt: t.receivedAt, encounterReceivedAt: t.firstReceivedAt, captures: t.captures, firstSeenAt: q.s.firstSeenAt, votes: q.votes, box: { width: q.s.width, height: q.s.height }, fix }),
      { decidedAt: Date.now(), accepted, held, confidence: c.score, reasons: c.reasons, gate, recordKind: kind },
    ) });
  };
  /** The latest capture read as `plate`, or the car such a capture was merged into. */
  const captureOf = (plate: string) => {
    const latest = [...queue].reverse();
    return latest.find((q) => q.s.plate === plate) ?? latest.find((q) => q.plates?.includes(plate)) ?? latest.find((q) => q.aliases?.includes(plate));
  };
  /**
   * One car, one queue entry: fold `dropped` into `kept` (its readings become variants, its badge and
   * state fill gaps) and release its frame. The window rolls from the latest repeat.
   */
  const mergeQueued = (kept: Queued, dropped: Queued, how: Record<string, unknown>) => {
    traces.merge(kept, dropped);
    mergeRt(kept, dropped);
    // Both captures' frames count for the one car. A doubtful merge only takes the other capture's
    // plates as aliases: its later readings still arrive here, and the officer always sees this car.
    const doubtfulMerge = carLink(asCandidate(kept), asCandidate(dropped)) === 'plate3';
    const aliases = [...kept.aliases ?? [], ...dropped.aliases ?? [], ...(doubtfulMerge ? [dropped.s.plate, ...dropped.plates ?? []] : [])];
    if (aliases.length) kept.aliases = [...new Set(aliases)];
    if (!doubtfulMerge) {
      kept.plates = [...new Set([...kept.plates ?? [], ...dropped.plates ?? [], dropped.s.plate])];
      if (kept.tallies || dropped.tallies) {
        kept.tallies = { ...dropped.tallies, ...kept.tallies };
        kept.votes = totalVotes(kept.tallies);
      }
    }
    for (const v of dropped.variants) if (!kept.variants.includes(v)) kept.variants.push(v);
    kept.variantFrames.push(...dropped.variantFrames.filter(f => !kept.variantFrames.some(k => k.variant === f.variant)));
    if (!kept.badge && dropped.badge) {
      kept.badge = dropped.badge;
      void saveLateMake(kept, makeFromText(dropped.badge), 'badge');
    }
    mergeReadState(kept.s, dropped.s);
    const latest = (dropped.lastAt ?? dropped.s.at) >= (kept.lastAt ?? kept.s.at);
    kept.lastAt = Math.max(kept.lastAt ?? kept.s.at, dropped.lastAt ?? dropped.s.at);
    if (latest) kept.lastLocation = dropped.lastLocation ?? dropped.meta.location ?? null;
    if (!kept.variants.includes(dropped.s.plate) && dropped.s.plate !== kept.s.plate) kept.variants.push(dropped.s.plate);
    persistReadings(kept);
    void patrol.release({path:dropped.s.path});
    void logDiag('dedup', { ...how, plate: plateKey(kept.s.plate), droppedPlate: plateKey(dropped.s.plate), link: carLink(asCandidate(kept), asCandidate(dropped)),
      keptAt: kept.s.at, keptManual: !!kept.s.manual, droppedAt: dropped.s.at, droppedManual: !!dropped.s.manual, dtMs: Math.abs(kept.s.at - dropped.s.at),
      distanceM: kept.meta.location && dropped.meta.location ? Math.round(distanceM(kept.meta.location, dropped.meta.location) * 10) / 10 : null });
  };
  /** State the officer set at review (interstate vehicles); null = as read or inferred. */
  let stateChoice: string | null = null;
  /** The state this capture will be recorded with, and where it came from. */
  const reviewState = (): { state: string; stateSource?: StateSource } =>
    stateChoice ? { state: stateChoice, stateSource: 'officer' } : resolveState(ocr?.registrationState ?? '', areaStateOf(captureList ?? list, settings().defaultState));
  /** Field test item 8: each variant's own frame at review, shown beside the capture's. */
  let variantCrops: {plate:string; url:string}[] = [];
  let nativeActive = false;
  /** The capture under review came from a patrol: it can only be checked or dismissed, not retaken. */
  let fromPatrol = false;

  /* ───────────── Real-time patrol alerts (1.6.0, owner 12/12/2026) ───────────── */

  /** Q3: how long the read waits for the payment provider before giving up (no 702 without it). */
  const PAYMENT_WAIT_MS = 5_000;
  let rtLists: { hot: HotList[]; allow: AllowList[] } | null = null;
  /** One check at a time per plate, so a second read sees the timing the first one started. */
  const rtChains = new Map<string, Promise<void>>();
  /** A plate opened in the result screen from a patrol alert; the run resumes when its workflow ends. */
  let alertHandoff: { item: Queued; button: ButtonId } | null = null;
  const alerts = new PatrolAlerts<Queued>({
    show: async (spec, item) => {
      // The hot-list pop-up's report and 60 s watchdog start as the banner opens (one hit at a time).
      if (spec.tone === 'hot' && item.rt?.verdict?.level === 'action' && item.rt.verdict.kind === 'hot') reportHot(item);
      const s = settings();
      await patrol.showAlert({ ...spec, sound: s.sound, vibrate: s.vibrate, volume: s.alertVolume });
    },
    close: () => patrol.closeAlert(),
    confirm: (spec) => patrol.showConfirm(spec),
  });

  const refreshRtLists = async () => {
    const [hot, allow] = await Promise.all([getHotLists(), getAllowLists()]);
    rtLists = { hot, allow };
    patrolHot = new Set(hot.flatMap((l) => l.entries).map((e) => plateKey(e.plate)));
    await patrol.setHotPlates({ plates: [...patrolHot] });
  };

  /** Two queued captures became one car: the kept one carries the real-time state and any alert. */
  const mergeRt = (kept: Queued, dropped: Queued) => {
    const d = dropped.rt;
    if (!d || d === kept.rt) return;
    if (!kept.rt) {
      kept.rt = d;
      alerts.retarget((q) => q.rt === d, kept);
      return;
    }
    alerts.forget((q) => q.rt === d);
    if (d.hot?.length) kept.rt.hot = [...(kept.rt.hot ?? []), ...d.hot];
    if (d.permit && !kept.rt.permit) { kept.rt.permit = d.permit; kept.rt.logo ??= d.logo; }
    else if (d.permit && d.permit.scanId !== kept.rt.permit?.scanId) {
      void retirePermitAtRead(dropped.s.plate, d).catch(() => { /* durable entry remains for review */ });
    }
    if (d.auto && d.auto.scanId !== kept.rt.auto?.scanId) void voidAutoTiming(d.auto, 'merged');
    // No record on either: what the other photo's logo gave is this car's too, and was shown already.
    if (!kept.rt.auto && !kept.rt.permit) kept.rt.logo ??= d.logo;
    kept.rt.makeShown ??= d.makeShown;
  };

  /** Report the exact hot-list hits of a capture (pop-up state, supervisor and dispatch, watchdog). */
  const reportHot = (item: Queued) => {
    const rt = item.rt!;
    const fresh = (rt.hotHits ?? []).filter((h) => h.strength === 'exact' && !rt.hot?.some((x) => x.entryId === h.entry.id)).map((h) => ({ h, scanId: uid() }));
    if (!fresh.length) return;
    const l = item.list;
    const answered = openHotAlert({
      hits: fresh.map(({ h, scanId }) => ({ list: h.list, entry: h.entry, scanId })),
      at: item.s.at,
      location: fixOf(item.meta.location),
      where: { listId: l.id, listName: l.name, ...(l.type === 'timed' && l.displayId ? { displayId: l.displayId } : {}) },
    });
    rt.hot = [...(rt.hot ?? []), ...fresh.map(({ h, scanId }) => ({ entryId: h.entry.id, answered, scanId }))];
  };

  const realtime = (item: Queued) => {
    if (!rtLists || !item.s.plate) return;
    item.rt ??= {};
    const key = plateKey(item.s.plate);
    const run = (rtChains.get(key) ?? Promise.resolve())
      .then(() => checkAtRead(item))
      .catch((e: unknown) => void logDiag('rt_error', { plate: key, error: (e as Error).message }));
    rtChains.set(key, run);
    void run.then(() => readUnsavedMake(item));
  };

  /** Q3: the payment lookup at the read, at most PAYMENT_WAIT_MS. */
  const lookupAtRead = async (item: Queued): Promise<PaymentLookup> => {
    if (!backendConfigured()) return { state: 'unchecked', reason: 'not_configured', at: Date.now() };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((ok) => (timer = setTimeout(() => ok(null), PAYMENT_WAIT_MS)));
    try {
      const sessions = await Promise.race([paymentSessions(item.s.plate, item.s.at), timeout]);
      if (sessions) return classifySessions(sessions, item.s.at, capturePlace(item.meta), Date.now());
    } catch { /* no answer: unchecked below */ } finally {
      clearTimeout(timer);
    }
    return { state: 'unchecked', reason: uncheckedReason({ configured: true, online: navigator.onLine }), at: Date.now() };
  };

  /** The check at the moment a plate is read: same rules as the review; nothing recorded but a timing (Q4). */
  const checkAtRead = async (item: Queued) => {
    const lists = rtLists;
    const rt = item.rt;
    if (!lists || !rt || !nativeActive) return;
    const l = item.list;
    const at = item.s.at;
    const plate = item.s.plate;
    const timed = l.type === 'timed';
    const [observations, flags] = await Promise.all([
      timed ? getAllObservations().then((os) => timingsAtShutter(os, at).observations) : Promise.resolve([] as Observation[]),
      // Permit zones too: permits added at the vehicle are held as tags (src/lib/fieldPermit.ts).
      timed || l.type === 'permit_zone' ? getFlags() : Promise.resolve([] as PlateFlag[]),
    ]);
    const res = evaluate({ at, plate, list: l, hotLists: lists.hot, allowLists: lists.allow, observations, flags, position: { fix: item.meta.location } });
    if (l.type === 'hot' && res.decision.kind === 'hot_match' && !res.hotHits.some((h) => h.list.id === l.id)) res.decision = { kind: 'hot_none' };
    const d = res.decision;
    rt.hotHits = res.hotHits;
    const paid = timed && !res.hotHits.length && (d.kind === 'timed_new' || d.kind === 'timed_resighting') && paymentRefs(item.meta.payment).length > 0;
    const lookup = paid ? await lookupAtRead(item) : undefined;
    const payment = lookup ? lookupCheck(lookup, capturePlace(item.meta), officerNumber(settings().officerNumber)) : null;
    if (lookup && !payment && lookup.reason !== 'not_configured') rt.paymentOffline = true;
    // Time first, then payment (offenceFor); a 702 only with a payment result at this read.
    const timing = d.kind === 'timed_resighting' ? d.observation
      : d.kind === 'timed_new' && payment && l.type === 'timed' ? newObservation({ id: 'read', list: l, plate, scanId: 'read', at, instance: d.instance, concession: d.concession })
        : undefined;
    let offer = timing ? offenceFor(payment ? { ...timing, payment: timingPayment(payment) } : timing, at) : null;
    if (offer?.code === '702' && !payment) offer = null;
    const verdict = patrolVerdict({ decision: d, hotHits: res.hotHits, offer });
    rt.verdict = verdict;
    void logDiag('rt_check', { plate: plateKey(plate), listId: l.id, decision: d.kind, verdict: verdict.level, ...(verdict.level !== 'none' ? { kind: verdict.kind } : {}),
      ...(offer ? { code: offer.code } : {}), ...(lookup ? { payment: lookup.state } : {}), latencyMs: Date.now() - at });
    // Design 27/12/2026: near a section's end the camera is not paused; the officer is asked at review.
    if (d.kind === 'section_ask') rt.note = `Near an end of the ${sectionPlaceName(d.ask.sign)}: no timer started`;
    if (d.kind === 'section_zone') rt.note = `In the ${sectionPlaceName(d.zone.sign)}: no timer`;
    if (!nativeActive) return;
    if (verdict.level === 'action' && verdict.kind === 'no_permit' && sessionPermitDisplayed.has(l.id, plate, at)) {
      rt.note = 'Permit zone: permit displayed earlier today';
      return;
    }
    if (verdict.level === 'action') {
      // Owner 27/12/2026: each vehicle alerts once for a red sign.
      const once = redSignAlertKey(l.id, verdict, Date.now());
      if (once && sessionRedSignAlerted.has(once, plate, at)) {
        rt.note = 'Red sign: alerted earlier';
        return;
      }
      if (once) sessionRedSignAlerted.add(once, plate, at);
      await alerts.raise(alertSpec(uid(), plate, verdict, res.hotHits, expiredPermitNo(d), permitOnRecord(d), Date.now(), zoneTagOf(d)), item);
      return;
    }
    if (verdict.level === 'confirm') {
      // Owner 15/12/2026: a valid permit that applies here is recorded now, with no review screen.
      const hit = verdict.kind === 'permit_valid' && !res.hotHits.length && (l.type === 'timed' || l.type === 'permit_zone')
        ? outrightPermit(d, (h) => rpAddressMatchAt(h, item.meta.location, item.meta.locationAgeMs, l)?.status === 'at_address')
        : null;
      if (hit && (l.type === 'timed' || l.type === 'permit_zone')) {
        const recorded = await recordPermitAtRead(item, l, d, hit).catch((e: unknown) => {
          void logDiag('rt_error', { plate: plateKey(plate), stage: 'permit_at_read', error: (e as Error).message });
          return false;
        });
        if (recorded) {
          rt.note = PERMIT_RECORDED_TEXT;
          void alerts.confirm({ plate, text: PERMIT_RECORDED_TEXT });
          return;
        }
      }
      const c = confirmSpec(plate, verdict.kind);
      rt.note = c.text;
      void alerts.confirm(c);
    } else if (rt.paymentOffline) rt.note = 'PAYMENT API OFFLINE';
    // Q4: a Multi capture with nothing to act on starts its timing now; the review shows it.
    // Not when the review would hold it (PR #46 review): no GPS fix with "Require GPS fix" on, or a
    // timing still running on another segment ("Seen elsewhere" waits for the officer's Confirm).
    if (d.kind !== 'timed_new' || l.type !== 'timed' || item.s.captureMode !== 'multi' || res.hotHits.length) return;
    if (!canRecordAtRead(settings().requireLocation, item.meta.location)) return;
    // No Parking starts for every vehicle.
    if (!isNoParking(d) && seenElsewhere(await getAllActiveObservations(), plateKey(plate), { listId: l.id, location: item.meta.timingLocation }, at).length) return;
    // The disability card (2 × time) already says the timing started; it is not replaced.
    if (nativeActive) await startTimingAtRead(item, l, d, lookup, verdict.level === 'none');
  };

  /** Q4: record the first sighting and start its timing from the patrol frame, as the review would. */
  const startTimingAtRead = async (item: Queued, l: TimedList, d: Extract<Decision, { kind: 'timed_new' }>, lookup: PaymentLookup | undefined, card = true) => {
    const rt = item.rt!;
    if (rt.auto) return;
    const response = await fetch(frameUrlFor(item.s));
    if (!response.ok) throw new Error('Capture unavailable');
    const frame = await fileToCanvas(await response.blob());
    const plateBox = { x: item.s.x, y: item.s.y, width: item.s.width, height: item.s.height };
    const plate = item.s.plate;
    const ev = await buildEvidence({ frame, crop: cropCanvas(frame, reviewRect(item.s, frame)), meta: item.meta, plateBox }, plate, l, __APP_VERSION__);
    const read = vehicleRead(makeFromText(item.badge ?? ''), vehicleColour(frame, plateBox), item.s.state ?? '', item.s.stateSource);
    const scanId = uid();
    const observationId = uid();
    let scan: ScanRecord = {
      id: scanId, listId: l.id, observationId, plate, key: plateKey(plate), ocrText: item.s.raw || plate, ocrPlate: plate,
      ocrEngine: 'patrol', ocrConfidence: null, corrected: false, outcome: 'recorded', meta: item.meta,
      image: ev.image, thumb: ev.thumb, sha256: ev.sha256, createdAt: Date.now(), ...(read ? { vehicleRead: read } : {}),
    };
    if (lookup) scan = { ...scan, ...withLookup(scan, lookup, capturePlace(item.meta), officerNumber(settings().officerNumber)) };
    const obs = newObservation({ id: observationId, list: l, plate, scanId, at: item.s.at, instance: d.instance, concession: d.concession });
    const payment = timingPaymentFromScans([scan], scanId);
    try {
      await saveScan(scan, payment ? { ...obs, payment } : obs, [], { scanId, observationId, listId: l.id, plate, raw: item.s.raw || plate, at: item.s.at, box: plateBox,
      frameWidth: frame.width, frameHeight: frame.height, ...(item.s.state ? { state: item.s.state } : {}), ...(item.s.stateSource ? { stateSource: item.s.stateSource } : {}),
      ...(item.badge ? { badge: item.badge } : {}), decision: d });
    } catch {
      app.toast('Timing could not be saved. Review this plate manually.', 'error');
      return;
    }
    rt.auto = { scanId, observationId, plate, decision: d, fix: gradeFix(item.meta.location, item.meta.capturedAt) };
    persistReadings(item);
    // A badge that arrived while the record was being saved.
    void saveLateMake(item, makeFromText(item.badge ?? ''), 'badge');
    patrolRecords.push({ scanId, candidate: asCandidate(item) });
    void logDiag('timing_open', { plate, listId: l.id, observationId, scanId, restriction: obs.restrictionCode, limitMinutes: obs.limitMinutes, allowanceEndsAt: obs.allowanceEndsAt ?? null, windowEndsAt: obs.windowEndsAt, atRead: true });
    // Shown only while this car is still the latest read: a slow evidence build must not put plate A's
    // card over the car the officer is now looking at.
    if (card && nativeActive && queue[queue.length - 1] === item) void alerts.confirm(timingStartedSpec(plate, obs.restrictionCode, obs.redSign ? obs.limitMinutes : undefined));
    readLogoOnPatrol(item, frame);
  };

  /**
   * Owner 15/12/2026: a valid permit that applies here (outrightPermit), recorded from the patrol
   * frame as the review would record it ("Exempt here"), so the plate needs no review screen.
   */
  const recordPermitAtRead = async (item: Queued, l: TimedList | PermitZoneList, d: Decision, hit: PermitHit): Promise<boolean> => {
    const rt = item.rt!;
    if (!canRecordAtRead(settings().requireLocation, item.meta.location)) return false;
    if (rt.permit) return true;
    if (rt.auto) return false;
    const confidence = confidenceOf(item);
    if (!clearsThreshold(confidence, permitGate())) {
      void logDiag('permit_at_read_held', { plate: item.s.plate, confidence: confidence.score, reasons: confidence.reasons });
      return false;
    }
    const response = await fetch(frameUrlFor(item.s));
    if (!response.ok) return false;
    const frame = await fileToCanvas(await response.blob());
    const plateBox = { x: item.s.x, y: item.s.y, width: item.s.width, height: item.s.height };
    const plate = item.s.plate;
    const ev = await buildEvidence({ frame, crop: cropCanvas(frame, reviewRect(item.s, frame)), meta: item.meta, plateBox }, plate, l, __APP_VERSION__);
    const read = vehicleRead(makeFromText(item.badge ?? ''), vehicleColour(frame, plateBox), item.s.state ?? '', item.s.stateSource);
    const address = d.kind === 'timed_permit' ? rpAddressMatchAt(hit, item.meta.location, item.meta.locationAgeMs, l) : null;
    const scan: ScanRecord = {
      id: uid(), listId: l.id, observationId: null, plate, key: plateKey(plate), ocrText: item.s.raw || plate, ocrPlate: plate,
      ocrEngine: 'patrol', ocrConfidence: null, corrected: false, outcome: 'permit_valid', meta: item.meta,
      image: ev.image, thumb: ev.thumb, sha256: ev.sha256, createdAt: Date.now(), ...(read ? { vehicleRead: read } : {}),
      exemption: permitExemption(hit, address), recordedAtRead: true,
    };
    await saveScan(scan, undefined, [], {
      scanId: scan.id, observationId: null, permit: true, listId: l.id, plate,
      raw: scan.ocrText, at: item.s.at, box: plateBox, frameWidth: frame.width, frameHeight: frame.height,
      state: item.s.state, stateSource: item.s.stateSource, badge: item.badge,
    });
    rt.permit = { scanId: scan.id, plate, fix: gradeFix(item.meta.location, item.meta.capturedAt), ...(d.kind === 'timed_permit' && hit.basis === 'RP' ? { byAddress: true } : {}) };
    persistReadings(item);
    void saveLateMake(item, makeFromText(item.badge ?? ''), 'badge');
    patrolRecords.push({ scanId: scan.id, candidate: asCandidate(item) });
    void logDiag('permit_at_read', { plate, listId: l.id, scanId: scan.id, permitNo: hit.entry.permitNo, basis: hit.basis ?? null, permitList: hit.list.id });
    readLogoOnPatrol(item, frame);
    return true;
  };

  /**
   * A banner answer that settles the plate: "Keep record" on a Clearway or No Stopping alert, or
   * "Visitor permit" on a permit-zone one (owner 27/12/2026). The officer is at the vehicle, so the
   * sighting is saved from the patrol frame and needs no review. False: it stays queued.
   */
  const recordAtAlert = async (item: Queued, as: 'red_sign' | 'visitor_permit'): Promise<boolean> => {
    const l = item.list;
    if ((l.type !== 'timed' && l.type !== 'permit_zone') || !canRecordAtRead(settings().requireLocation, item.meta.location)) return false;
    const response = await fetch(frameUrlFor(item.s));
    if (!response.ok) return false;
    const frame = await fileToCanvas(await response.blob());
    const plateBox = { x: item.s.x, y: item.s.y, width: item.s.width, height: item.s.height };
    const plate = item.s.plate;
    const ev = await buildEvidence({ frame, crop: cropCanvas(frame, reviewRect(item.s, frame)), meta: item.meta, plateBox }, plate, l, __APP_VERSION__);
    const read = vehicleRead(makeFromText(item.badge ?? ''), vehicleColour(frame, plateBox), item.s.state ?? '', item.s.stateSource);
    const seen: ScanRecord = {
      id: uid(), listId: l.id, observationId: null, plate, key: plateKey(plate), ocrText: item.s.raw || plate, ocrPlate: plate,
      ocrEngine: 'patrol', ocrConfidence: null, corrected: false, outcome: as === 'red_sign' ? 'reviewed' : 'permit_unconfirmed', meta: item.meta,
      image: ev.image, thumb: ev.thumb, sha256: ev.sha256, createdAt: Date.now(), ...(read ? { vehicleRead: read } : {}), recordedAtRead: true,
    };
    const scan = as === 'red_sign' ? seen : permitZoneDismissal({ scan: seen, reason: 'visitor_permit', at: Date.now(), officerNumber: officerNumber(settings().officerNumber) });
    await saveScan(scan);
    if (as === 'visitor_permit') await tagVisitor(scan, l);
    const rt = item.rt ??= {};
    rt.keptScanId = scan.id;
    if (!read?.make) void saveLateMake(item, rt.logo?.known(item.s.path) ?? '', 'logo');
    patrolRecords.push({ scanId: scan.id, candidate: asCandidate(item) });
    const i = queue.indexOf(item);
    if (i >= 0) queue.splice(i, 1);
    traceDecision(item, false, 'alert', confidenceOf(item), settings().autoReviewThreshold, 'none');
    void patrol.release({ path: item.s.path });
    for (const v of item.variantFrames) void patrol.release({ path: v.path });
    if (as === 'red_sign') void logDiag('red_sign_kept', { plate, listId: l.id, scanId: scan.id, sign: item.meta.restriction?.redSign ?? null });
    else void logDiag('permit_zone_dismissed', { plate, reason: 'visitor_permit', scanId: scan.id, listId: l.id, atRead: true });
    return true;
  };

  /** Field test 15/12/2026: how sure the patrol read is (src/lib/reviewConfidence.ts). */
  const confidenceOf = (q: Queued) => readConfidence({ plate: q.s.plate, raw: q.s.raw, variants: q.variants, votes: q.aliases ? undefined : q.votes, state: q.s.state, stateSource: q.s.stateSource });
  /**
   * The confidence a valid permit needs to be recorded with no review: the officer's threshold, and
   * never below the calibrated 80 even with automatic review off (a misread matching another car's
   * permit must not be exempted unseen, 15/12/2026).
   */
  const permitGate = () => Math.max(PERMIT_CONFIDENCE_FLOOR, settings().autoReviewThreshold);
  /**
   * Why a queued capture still needs the officer, or null when it can be accepted without a review
   * screen: a timing started at the read or a permit recorded at the read, read with confidence.
   */
  const needsReview = (q: Queued, hot: readonly HotList[], gate: number): HeldBecause | null => {
    if (q.photo) return 'restored';
    if (!q.rt?.auto && !q.rt?.permit) return 'no_record_at_read';
    // Any reading of the car, outvoted or not: a listed plate is never accepted unseen.
    if (hot.some((h) => h.entries.some((e) => [q.s.plate, ...q.variants].some((p) => comparePlates(p, e.plate) !== 'none')))) return 'hot';
    if (q.rt.hotHits?.length) return 'hot';
    if (q.rt.verdict?.level === 'action') return 'action';
    // Owner 26/12/2026: never accepted unseen on a fix older than 2 s or worse than 10 m (5 m when the
    // permit was matched to its registered address), for this capture and for the record saved at the read.
    if (!fixesAcceptable(gradeFix(q.meta.location, q.meta.capturedAt), q.rt.permit ?? q.rt.auto)) return 'location';
    // Review of #212: the shutter read another plate than the record saved at the read; its confidence
    // says nothing about that record.
    if (!hasOwnRecord(q)) return 'other_plate';
    const c = confidenceOf(q);
    return clearsThreshold(c, gate) ? null : 'confidence';
  };

  /** Accepted without a review screen: noted on the scan for audit, and marked reviewed. */
  const markAutoReviewed = (scanId: string, c: ReadConfidence, gate: number) =>
    markScanReviewed(scanId, { confidence: c.score, threshold: gate, at: Date.now(), reasons: c.reasons });

  /** A timing started at the read for a capture the officer corrected or dismissed: closed, kept as evidence. */
  /** Closes a timing started at the read, unless it was seen again since; true when it was reset. */
  const voidAutoTiming = (auto: AutoTiming, why: string): Promise<boolean> => voidTimingAtRead(auto, why);

  /** Review of a capture whose timing started at the read: its result, unless the plate is now on a hot list. */
  const showAutoTiming = async (auto: AutoTiming, plate: string): Promise<boolean> => {
    const hot = await getHotLists();
    if (hot.some((h) => h.entries.some((e) => comparePlates(plate, e.plate) !== 'none'))) return false;
    // Saved at the read, before its photo was read for a make: fill a blank one now.
    const read = reviewMake(auto.scanId, plate);
    if (read.make || read.source === 'unclear') await fillTimingMake(auto.scanId, plate, read.make, read.source).catch(() => undefined);
    const [saved, observation] = await Promise.all([getScan(auto.scanId), getObservation(auto.observationId)]);
    if (!saved || !observation || observation.status !== 'active') return false;
    await reviewed(auto.scanId).catch(() => undefined);
    captureId = saved.id;
    // Its No Parking timer started at the read, not now.
    redSignClosed = saved.id;
    evidence = { image: saved.image, thumb: saved.thumb, sha256: saved.sha256 };
    result = await elsewhereOf({ plate, observation, decision: auto.decision, hotHits: [], comparison: null, saved, possibleFirsts: new Map(), hotScanIds: {} });
    return true;
  };

  /** The officer pressed a banner button. */
  const onAlertAnswer = async (id: string, button: ButtonId) => {
    const item = await alerts.answer(id, button);
    if (!item) return;
    item.rt ??= {};
    const v = item.rt.verdict;
    void logDiag('rt_answer', { plate: plateKey(item.s.plate), button, kind: v && v.level === 'action' ? v.kind : null });
    const hotAnswer = button === 'code1' ? 'code1' : button === 'confirmed' ? 'interaction' : button === 'hot_dismiss' ? 'safe_clear' : null;
    if (hotAnswer) {
      // Confirmed and Dismiss are logged against the officer number: without one, the pop-up asks for it.
      if (hotAnswer !== 'code1' && !currentOfficer()) return openFromAlert(item, button);
      // This capture's own group: another hit may be on screen or waiting (R05 follow-up).
      const answered = respond(hotAnswer, '', undefined, item.rt.hot?.map((h) => h.scanId) ?? []).catch((e: unknown) => app.toast(`Hot-list answer not logged: ${(e as Error).message}`, 'error'));
      // The next hot banner opens a new pop-up: this answer settles first, so it is logged against
      // its own hit (PR #46 review). Code 1 never waits.
      if (hotAnswer !== 'code1') await answered;
    }
    const effect = answerEffect(button);
    if (effect.then === 'open') return openFromAlert(item, button);
    // Q7 and offence Dismiss: the plate stays queued for its full review at the end of the run.
    item.rt.note = effect.note;
    if (button === 'dismiss_no_permit' || button === 'visitor_permit') sessionPermitDisplayed.add(item.list.id, item.s.plate, item.s.at);
    const settles = button === 'keep_record' ? 'red_sign' : button === 'visitor_permit' ? 'visitor_permit' : null;
    if (settles && !await recordAtAlert(item, settles).catch((e: unknown) => {
      void logDiag('rt_error', { plate: plateKey(item.s.plate), stage: `${settles}_record`, error: (e as Error).message });
      return false;
    })) item.rt.note = settles === 'red_sign' ? 'Red sign: not saved yet. Check it here to keep the record' : 'Visitor permit: not saved yet. Check it here and record it';
    // Owner 12/12/2026: Code 1 is the man-down / duress alarm. The patrol ends, like the SOS
    // button, so the red Code 1 banner is on screen; the queue goes to the review.
    if (effect.then === 'end') return void (await patrol.stop());
    await alerts.resume();
  };

  /**
   * Option b: the plate opens in the existing result screen over the paused camera (kept bound); it
   * leaves the queue, and the run resumes when that workflow ends (resetToLive).
   */
  const openFromAlert = async (item: Queued, button: ButtonId) => {
    const at = queue.indexOf(item);
    if (at >= 0) queue.splice(at, 1);
    // Capture M0: held for the officer during the run (PR #143 review).
    const kind = item.rt?.permit ? 'permit' : item.rt?.auto ? 'timing' : 'none';
    traceDecision(item, false, 'alert', confidenceOf(item), kind === 'permit' ? permitGate() : settings().autoReviewThreshold, kind);
    alertHandoff = { item, button };
    try {
      await patrol.hidePanel();
      await openItem(item);
      await patrol.release({ path: item.s.path });
    } catch (e) {
      // Could not open it: back in the queue for the review, and the run carries on.
      alertHandoff = null;
      queue.splice(at >= 0 ? Math.min(at, queue.length) : queue.length, 0, item);
      app.toast(`Could not open ${item.s.plate}: ${(e as Error).message}`, 'error');
      await backToPatrol();
      return;
    }
    app.update();
    // A possible hot-list plate is verified on the confirm screen's look-alike check first.
    if (button === 'check') return;
    await check();
    if (phase !== 'result' || !result) return;
    if (button === 'issue') {
      const offer = currentOffer();
      if (offer) await openHandoff(offer);
    } else if (button === 'not_exempt') {
      if (result.decision.kind === 'timed_permit') await declinePermit();
      else if (result.decision.kind === 'zone_permits') await finishZoneCheck();
    } else if (button === 'drtv' || button === 'warning') {
      // Owner 15/12/2026: recorded straight from the banner; the result shows it, Next resumes the run.
      await dismissOffence(button === 'drtv' ? 'driver_returned' : 'warning');
    }
    app.update();
  };

  const backToPatrol = async () => {
    await refreshRtLists().catch(() => undefined);
    await patrol.showPanel().catch(() => undefined);
    await alerts.resume();
  };

  /**
   * Owner 13/12/2026: timings started at the read whose plate was never reviewed (the app was closed
   * with the review open) are reviewed now, from the saved photo, oldest first. One already worked
   * since (seen again, closed) is dropped.
   */
  const restoreUnreviewed = async (): Promise<Queued[]> => {
    if (nativeActive || queue.length) return [];
    const out: Queued[] = [];
    for (const e of (await awaitingReview()).sort((a, b) => a.at - b.at)) {
      const [scan, obs, l] = await Promise.all([getScan(e.scanId), e.observationId === null ? undefined : getObservation(e.observationId), getList(e.listId)]);
      if (!scan || !l || !stillToReview(e, scan, obs) || !(scan.image instanceof Blob) || !scan.image.size) { await reviewed(e.scanId); continue; }
      const bmp = await createImageBitmap(scan.image);
      const g = evidenceGeometry(e, bmp.width);
      bmp.close();
      out.push({
        s: { plate: e.plate, raw: e.raw, at: e.at, path: '', ...g.box, ...(e.state ? { state: e.state } : {}), ...(e.stateSource ? { stateSource: e.stateSource } : {}), manual: false, captureMode: 'multi' },
        meta: scan.meta, list: l, variants: e.variants ?? [], votes: e.votes, variantFrames: [], ...(e.badge ? { badge: e.badge } : {}),
        rt: { ...(e.observationId === null ? { permit: { scanId: e.scanId, plate: e.plate } }
          : { auto: { scanId: e.scanId, observationId: e.observationId, plate: e.plate, decision: e.decision } }), note: 'Not reviewed before the app closed' },
        photo: { image: scan.image, frameHeight: g.frameHeight },
      });
    }
    if (out.length) void logDiag('review_restored', { count: out.length, plates: out.map((q) => q.s.plate) });
    return out;
  };

  const reviewNext = async () => {
    // Owner decision 2026-12-06: a plate dismissed this session is not offered again near where it was dismissed.
    // Officer safety (PR #19 review): a hot-list plate is never suppressed, including one listed
    // since the patrol started or one that only looks like a dismissed plate.
    const hotLists = await getHotLists().catch(() => [] as HotList[]);
    const hotNow = new Set(hotLists.flatMap(h => h.entries.map(e => plateKey(e.plate))));
    // Owner 15/12/2026: a valid permit recorded at the read, or a timing started at the read, needs no
    // review screen when the read is confident (src/lib/reviewConfidence.ts). Hot-list plates and
    // look-alikes, offences and doubtful reads stay for the officer.
    const threshold = settings().autoReviewThreshold;
    const accepted: string[] = [];
    for (let i = queue.length - 1; i >= 0; i--) {
      const q = queue[i]!;
      const kind = q.rt?.permit ? 'permit' : q.rt?.auto ? 'timing' : null;
      if (!kind) { traceDecision(q, false, q.photo ? 'restored' : 'no_record_at_read', confidenceOf(q), threshold, 'none'); continue; }
      const gate = kind === 'permit' ? permitGate() : threshold;
      if (kind === 'timing' && threshold <= 0) { traceDecision(q, false, 'threshold_off', confidenceOf(q), threshold, kind); continue; }
      const why = needsReview(q, hotLists, gate);
      const c = confidenceOf(q);
      if (why) {
        traceDecision(q, false, why, c, gate, kind);
        if (!autoReviewLogged.has(q)) {
          autoReviewLogged.add(q);
          void logDiag('review_kept', { plate: q.s.plate, kind, why, confidence: c.score, reasons: c.reasons, gate, ...(q.votes ? { votes: q.votes } : {}) });
        }
        continue;
      }
      const scanId = q.rt!.permit?.scanId ?? q.rt!.auto!.scanId;
      if (kind === 'timing') {
        // The timing must still be the one started at this read (not merged, closed or seen since).
        const obs = await getObservation(q.rt!.auto!.observationId).catch(() => undefined);
        if (!obs || obs.status !== 'active') { traceDecision(q, false, 'timing_closed', c, gate, kind); continue; }
      }
      if (!await markAutoReviewed(scanId, c, gate).catch(() => false)) continue;
      traceDecision(q, true, null, c, gate, kind);
      queue.splice(i, 1);
      accepted.push(q.s.plate);
      void logDiag('review_auto', { plate: q.s.plate, kind, scanId, confidence: c.score, reasons: c.reasons, gate, ...(q.votes ? { votes: q.votes } : {}) });
      if (q.s.path) readMakeThenRelease(q);
      for (const v of q.variantFrames) void patrol.release({path:v.path});
    }
    if (accepted.length) {
      autoAccepted += accepted.length;
      app.toast(`${accepted.length} confident ${accepted.length === 1 ? 'read' : 'reads'} accepted without review`, 'success');
    }
    while (queue[0] && !hotNow.has(plateKey(queue[0].s.plate)) && sessionDismissed.suppresses(queue[0].s.plate, queue[0].meta.location)) {
      const skipped = queue.shift()!;
      traceDecision(skipped, false, 'suppressed', confidenceOf(skipped), threshold, skipped.rt?.permit ? 'permit' : skipped.rt?.auto ? 'timing' : 'none');
      void logDiag('suppressed', { stage: 'review', plate: skipped.s.plate });
      if (skipped.rt?.auto) void voidAutoTiming(skipped.rt.auto, 'suppressed');
      if (skipped.rt?.permit) await retirePermitAtRead(skipped.s.plate, skipped.rt);
      if (skipped.s.path) void patrol.release({path:skipped.s.path});
      for (const v of skipped.variantFrames) void patrol.release({path:v.path});
    }
    const item = queue[0];
    if (!item) { await startCamera(); return; }
    try {
      await openItem(item);
      queue.shift();
      if (item.s.path) await patrol.release({path:item.s.path});
    } catch (e) { phase = 'no_camera'; cameraMessage = (e as Error).message; }
    app.update();
  };

  /** Load a patrol capture into the review screen: end-of-run review, or opened from a patrol alert. */
  const openItem = async (item: Queued) => {
      let frame: HTMLCanvasElement;
      if (item.photo) {
        // The saved evidence photo without its data bar, so a corrected plate's new photo is not stamped twice.
        const full = await fileToCanvas(item.photo.image);
        frame = cropCanvas(full, { x: 0, y: 0, width: full.width, height: Math.min(full.height, item.photo.frameHeight) });
      } else {
        const response = await fetch(frameUrlFor(item.s));
        if (!response.ok) throw new Error('Capture unavailable');
        frame = await fileToCanvas(await response.blob());
      }
      const crop = cropCanvas(frame,reviewRect(item.s,frame));
      variantCrops = [];
      for (const v of item.variantFrames) {
        try {
          const r = await fetch(frameUrlFor(v));
          if (r.ok) {
            const vf = await fileToCanvas(await r.blob());
            variantCrops.push({plate:v.variant, url:cropCanvas(vf,reviewRect(v,vf)).toDataURL('image/jpeg')});
          }
        } catch { /* the variant stays offered as text */ }
        void patrol.release({path:v.path});
      }
      pending = {frame,crop,meta:item.meta,plateBox:{x:item.s.x,y:item.s.y,width:item.s.width,height:item.s.height}};
      captureList = item.list;
      cropUrl = crop.toDataURL('image/jpeg');
      plateInput = item.s.plate;
      const candidates = [...new Set([item.s.plate,...item.variants].filter(Boolean))];
      let make = makeFromText(item.badge ?? '');
      // Field test item 7: no badge read during patrol (OCR reads the guide only), so read badge words
      // over the whole saved frame, around this plate.
      if (!make && hasNativeOcr()) {
        make = await within(readFrameMake(frame, item.s), MAKE_WAIT_MS, '');
      }
      await readLogoInReview(item, frame, make);
      ocr = {plate:plateInput,candidates,confidence:0,rawText:item.s.raw || plateInput,durationMs:0,engine:'patrol',...(make ? {make} : {}),...(item.s.state && item.s.stateSource !== 'inferred' ? {registrationState:item.s.state} : {})};
      // Field test 2026-12-08 item 2: the state format fix in patrol too (the native reader applies
      // it per frame; this covers a reading it left). The fix is primary, the raw read a variant.
      if (item.s.plate) {
        const asRead = plateTokens(item.s.raw ?? '').join('');
        const listed = await listedPlates();
        const shown = reviewReadings(item.s.plate, asRead && asRead !== item.s.plate && isValidPlate(asRead) ? [...candidates, asRead] : candidates, item.s.state, item.s.raw ?? '', listed);
        if (shown.plate !== item.s.plate) void logDiag('state_format', { state: item.s.state ?? '', read: item.s.plate, plate: shown.plate, patrol: true });
        ocr = { ...ocr, ...shown };
        plateInput = ocr.plate;
        if (item.votes) {
          const voted = votedReadings(ocr.plate, ocr.candidates, item.votes, listedReading(item.s.plate, item.s.raw ?? '', item.s.state, listed));
          if (voted.plate !== ocr.plate) void logDiag('vote_leader', { read: ocr.plate, plate: voted.plate, votes: item.votes });
          ocr = { ...ocr, ...voted };
          plateInput = ocr.plate;
        }
        const series = vicSeriesFix(ocr.plate, item.s.state);
        if (series) {
          void logDiag('vic_series_fix', { read: ocr.plate, plate: series });
          ocr = { ...ocr, plate: series, candidates: [...new Set([series, ...ocr.candidates])] };
          plateInput = series;
        }
        ocr = { ...ocr, candidates: withOqReadings(ocr.plate, ocr.candidates) };
      }
      fromPatrol = true;
      reviewing = item;
      manualChain = null;
      manualCount = 0;
      autoTiming = item.s.captureMode === 'multi';
      // A hot-list hit already put to the officer on the patrol banner is not asked again (1.6.0).
      for (const h of item.rt?.hot ?? []) hotAlerted.set(h.entryId, { answered: h.answered, scanId: h.scanId });
      phase = 'confirm';
  };

  const beginPatrol = async (mode:'walking'|'vehicle') => {
    if (nativeActive || !list) return;
    nativeActive = patrolCameraRunning = true;
    autoAccepted = 0;
    traces.startPatrol(); gapWatch.reset();
    // Owner 12/12/2026: Android 15+ will not let the app lift Do Not Disturb, so the officer is told
    // before the run when it blocks alarms (the banner then only vibrates).
    const health = settings().sound ? await patrol.permissionHealth().catch(() => null) : null;
    if (health?.alarmsBlockedByDnd && await app.confirm({
      title: 'Do Not Disturb is blocking alarms',
      body: 'Patrol alerts will vibrate but make no sound. Android does not let PlateWatch override this: allow alarms in Do Not Disturb.',
      confirmLabel: 'Allow alarms',
      cancelLabel: 'Start without sound',
    })) {
      nativeActive = patrolCameraRunning = false;
      void patrol.openDndSettings();
      return;
    }
    // WS3 3.4 (OQ33-1): the capture-mode explainer is a one-line card per mode on the native
    // patrol camera, with Don't show again per mode (PatrolCamera / ModeExplainer).
    try {
      const [hot,allow] = await Promise.all([getHotLists(),getAllowLists()]);
      const selected = structuredClone(list);
      const hotKeys = new Set(hot.flatMap(l => l.entries).map(e => plateKey(e.plate)));
      patrolHot = hotKeys;
      // 1.6.0: every plate is checked against these at the read (refreshed after each worked plate).
      rtLists = { hot, allow };
      alerts.reset();
      listeners.push(await patrol.addListener('sighting', s => {
        // Best fix produced at or before the frame; a later fix must not displace older valid ones.
        const location = geo.latestAtCapture(s.at);
        // Field test item 3: no state read on the plate → the patrol area's state, flagged inferred.
        const st = resolveState(s.state ?? '', areaStateOf(selected, settings().defaultState));
        s.state = st.state || undefined;
        s.stateSource = st.stateSource;
        // 8 Dec item 4: an empty shutter capture is answered on the native "No plate read" alert, never
        // queued (older native builds still send it: drop it here too).
        if (isEmptyManualCapture(s)) { void patrol.release({path:s.path}); return; }
        void logDiag('sighting', { mode, listId: selected?.id ?? null, manual: !!s.manual, captureMode: s.captureMode, plate: s.plate, raw: s.raw ?? s.plate, badge: s.badge ?? '', state: s.state ?? '', stateSource: s.stateSource ?? null, zoom: s.zoom, fix: fixInfo(location, s.at) });
        const item: (typeof queue)[number] = {s,list:selected,variants:[] as string[],variantFrames:[] as Required<PlateVariant>[],...(s.badge ? {badge:s.badge} : {}),meta:{...(currentOfficer() ? {officerNumber:currentOfficer()} : {}),capturedAt:s.at,capturedAtLocal:toLocalIso(s.at),timeZone:deviceTimeZone(),location,
          locationAgeMs:location ? s.at-location.timestamp:null,userAgent:navigator.userAgent,
          ...captureContext(selected, s.at, { fix: location })}};
        if (captureTraceEnabled(settings().diagnostics)) traces.register(item, Date.now(), mode);
        // Owner decision 2026-12-06: dismissed earlier this session near here → not queued again.
        // Officer safety (PR #19 review): hot-list plates are never suppressed, even as a variant of a dismissed plate.
        if (!hotKeys.has(plateKey(s.plate)) && sessionDismissed.suppresses(s.plate, location)) {
          traceDecision(item, false, 'suppressed', confidenceOf(item), settings().autoReviewThreshold, 'none');
          void logDiag('suppressed', { stage: 'patrol', mode, plate: s.plate });
          void patrol.release({path:s.path});
          return;
        }
        // One vehicle, one queue entry (field test item 1): same plate or linked variant, rolling time
        // window and GPS radius (owner decision 2026-12-06); manual wins. Field test 2026-12-07 2.1:
        // also plates within 2 edits. Never the badge alone: that is only a make (review PW02).
        const dedup = dedupSighting(queue.map(asCandidate), asCandidate(item), undefined, isHot);
        if (dedup.action === 'add') { queue.push(item); realtime(item); }
        else {
          const kept = dedup.action === 'replace' ? item : queue[dedup.index]!;
          const dropped = dedup.action === 'replace' ? queue[dedup.index]! : item;
          const badgeBefore = queue[dedup.index]!.badge;
          mergeQueued(kept, dropped, { mode, action: dedup.action });
          // The window rolls: this repeat restarts it, from where it was seen.
          kept.lastAt = Math.max(kept.lastAt ?? kept.s.at, item.s.at);
          kept.lastLocation = location;
          if (dedup.action === 'replace') queue[dedup.index] = item;
          // The other capture's badge is new for this car.
          if (kept.badge && kept.badge !== badgeBefore) {
            if (kept === item) void saveLateMake(kept, makeFromText(kept.badge), 'badge');
            showUnsavedMake(kept);
          }
        }
      }));
      listeners.push(await patrol.addListener('noRead', n => { void logDiag('no_read', noReadEvent(n.choice, n.state)); }));
      listeners.push(await patrol.addListener('variant', v => {
        void logDiag('variant', { mode, plate: v.plate, variant: v.variant });
        // Attach to the latest capture of that plate; offered as a candidate chip at review.
        const item = captureOf(v.plate);
        if (item && !item.variants.includes(v.variant)) item.variants.push(v.variant);
        if (item) persistReadings(item);
        if (v.path) {
          if (item && !item.variantFrames.some(f => f.variant === v.variant))
            item.variantFrames.push({plate:v.plate, variant:v.variant, path:v.path, x:v.x ?? 0, y:v.y ?? 0, width:v.width ?? 0, height:v.height ?? 0});
          else void patrol.release({path:v.path});
        }
      }));
      // Phase 02b: frame counts for a captured car, kept for its review (the latest report of each count wins).
      listeners.push(await patrol.addListener('votes', v => {
        const item = captureOf(v.plate);
        if (!item) return;
        if (!item.aliases?.includes(v.plate)) {
          item.tallies = { ...item.tallies, [v.car]: { ...v.votes } };
          item.votes = totalVotes(item.tallies);
        }
        if (v.tails) item.tails = v.tails;
        for (const r of Object.keys(v.votes)) if (r !== item.s.plate && !item.variants.includes(r)) item.variants.push(r);
        persistReadings(item);
      }));
      listeners.push(await patrol.addListener('badge', b => {
        void logDiag('badge', { mode, plate: b.plate, badge: b.badge });
        // Badge read just after the capture: the make of the latest capture of that plate.
        const item = captureOf(b.plate);
        if (item && !item.badge) {
          item.badge = b.badge;
          void saveLateMake(item, makeFromText(b.badge), 'badge');
          showUnsavedMake(item);
        }
      }));
      listeners.push(await patrol.addListener('zoom', ({ratio}) => void app.updateSettings({cameraZoom: ratio})));
      listeners.push(await patrol.addListener('stats', stats => {
        const problems = statsProblems(stats);
        void logDiag('patrol_stats', {...stats, ...(problems.length ? { problems } : {})});
        if (captureTraceEnabled(settings().diagnostics)) {
          const gap = gapWatch.observe(Date.now(), stats, document.visibilityState === 'hidden');
          if (gap) void logDiag('capture_gap', { mode, ...gap, thermal: stats.thermal ?? null, heatLevel: stats.heatLevel ?? null });
        }
        sampleBeat.tick(Date.now());
      }));
      listeners.push(await patrol.addListener('camera', info => void logDiag('patrol_camera', {mode, ...info})));
      listeners.push(await patrol.addListener('lifecycle', l => {
        const d = lifecycleDiag(mode, l);
        void logDiag('patrol_lifecycle', d.data, d.at);
      }));
      listeners.push(await patrol.addListener('sos', () => void raiseCode1({ cause: 'duress' })));
      listeners.push(await patrol.addListener('alertAnswer', a => void onAlertAnswer(a.id, a.button)));
      listeners.push(await patrol.addListener('torch', t => {
        torchWanted = t.on;
        void logDiag('torch', { surface: 'patrol', mode, requested: t.requested, on: t.on });
      }));
      listeners.push(await patrol.addListener('finished',async () => {
        nativeActive = patrolCameraRunning = false;
        void logDiag('patrol_end', { mode, queued: queue.length, alertsWaiting: alerts.pending, permitsRecorded: queue.filter((q) => q.rt?.permit).length,
          timingsAtRead: queue.filter((q) => q.rt?.auto).length, autoReviewThreshold: settings().autoReviewThreshold,
          confidence: queue.map((q) => confidenceOf(q).score) });
        await Promise.all(listeners.splice(0).map(h => h.remove()));
        alerts.reset();
        rtLists = null;
        // Checks still running finish before the review uses the queue (PR #46 review): a timing
        // started at the read is then on its plate, to be shown or closed there.
        await Promise.allSettled([...rtChains.values()]);
        rtChains.clear();
        // A plate still open from an alert is finished there; the review follows (resetToLive).
        const working = alertHandoff !== null;
        alertHandoff = null;
        if (!disposed && !working) await reviewNext();
      }));
      // 6.2: the WebView camera has stopped and released its tracks before the native bind.
      void logDiag('camera_released', { mode, ...(await camera.stop()) });
      void logDiag('patrol_start', { mode, captureMode: 'multi', zoom: settings().cameraZoom, torch: torchWanted });
      const areaState = areaStateOf(list, settings().defaultState);
      const regoCheck = regoCheckFor(areaState);
      // The last patrol's photos still waiting for a make give way to this one (review PW07).
      patrolPhotos.clear();
      await patrol.start({mode, captureMode: 'multi', zoom: settings().cameraZoom, presets: [...ZOOM_PRESETS], diagnostics: settings().diagnostics, hotPlates: [...patrolHot], sos: true, torch: torchWanted, state: areaState, ...(regoCheck ? {regoCheck} : {})});
    } catch(e) {
      nativeActive = patrolCameraRunning = false;
      alerts.reset();
      rtLists = null;
      await Promise.all(listeners.splice(0).map(h => h.remove()));
      app.toast((e as Error).message,'error');
      if (!queue.length) await startCamera();
    }
  };

  /** Decisions that, with no offer, hot hit, open question or sheet, need nothing from the officer. */
  const QUIET_DECISIONS = new Set<Decision['kind']>(['timed_new', 'timed_exempt', 'timed_flag_exempt', 'timed_not_in_force', 'timed_resighting', 'timed_dismissed', 'allow_member', 'allow_none', 'hot_none']);
  /** In the end-of-run review with plates still to review. */
  const patrolReviewing = (): boolean => fromPatrol && !!reviewing && !nativeActive && queue.length > 0;
  /** The next screen is another manual entry: the camera (or typed entry) it needs is still there. */
  const manualNext = (): boolean => !disposed && !fromPatrol && !nativeActive &&
    (manualChain === 'photo' ? camera.active : manualChain === 'typed');
  const typedNext = (): boolean => manualNext() && manualChain === 'typed';
  /** A patrol review or manual entry result the officer has nothing to do on (see `advance`). */
  const quietResult = (r: ResultState | null): r is ResultState & { saved: ScanRecord } =>
    !!r?.saved && phase === 'result' && (patrolReviewing() || manualNext()) &&
    QUIET_DECISIONS.has(r.decision.kind) && !r.hotHits.length && !openDecision(r) && !currentOffer(r) &&
    lookupFor === null && !needsLookup(r) && (!r.elsewhere?.length || !!r.elsewhereConfirmed) &&
    !r.saved.infringement && !dismissOpen && !manualOpen && !permitForm && !handoffOffer && !positionAsk &&
    !topUp.open && !vehicleDraft && !editing && !viewer.isOpen() && !app.modalOpen() && !advanceStayed.has(r.saved.id);
  const cancelAdvance = () => {
    if (advance) window.clearTimeout(advance.timer);
    advance = null;
  };
  /** Called on each render: start, keep or drop the move to the next plate. */
  const syncAdvance = () => {
    const r = result;
    if (!quietResult(r)) return void cancelAdvance();
    if (advance?.scanId === r.saved.id) return;
    cancelAdvance();
    const scanId = r.saved.id;
    advance = {
      scanId, due: Date.now() + ADVANCE_MS,
      timer: window.setTimeout(() => {
        const now = result;
        advance = null;
        if (!quietResult(now) || now.saved.id !== scanId) return void app.update();
        void logDiag('review_advanced', { plate: now.plate, decision: now.decision.kind, scanId, ...(manualNext() ? { manual: true } : {}) });
        nextScan();
      }, ADVANCE_MS),
    };
    app.update();
  };
  const stayOnResult = () => {
    if (advance) advanceStayed.add(advance.scanId);
    cancelAdvance();
    app.update();
  };

  /**
   * The result's main button. After a typed entry it opens the next one; its time and GPS are
   * read again when the officer starts typing (`refreshTypedMeta`), not when it opens. After a
   * photo entry it goes back to the camera: the photo, time and GPS are evidence, taken only when
   * the officer, at the next vehicle, presses Manual.
   */
  const nextScan = () => {
    if (disposed) return;
    const typed = manualNext() && manualChain === 'typed';
    resetToLive(typed);
    if (typed && phase === 'no_camera') void typedCapture(true);
  };

  /** `typedNext`: the next typed entry opens next, so stay off the camera (and the patrol restart). */
  const resetToLive = (typedNext = false) => {
    noteUndealt();
    cancelAdvance();
    typedStale = false;
    typedRefresh = null;
    // Warnings are read again for the next result (one may have been recorded on this one).
    plateWarnings.clear();
    fromPatrol = false;
    reviewing = null;
    logoRead = null;
    suggestions = [];
    dismissed = '';
    lookalikes = [];
    hotConfirmed.clear();
    hotDeclined.clear();
    hotAlerted.clear();
    permitDecided = false;
    lookalikePrompt = null;
    tooEarlyPrompt = null;
    tooEarlyRecord = false;
    sectionAnswers = {};
    sectionPrompt = null;
    hintSources = null;
    payForm = emptyPayForm();
    captureId = undefined;
    seenExpiredPermit = undefined;
    captureList = undefined;
    // PR 159 review: a restored plate may be of another list, even an expired one; the run is not.
    list = runList;
    corrections = [];
    manualOpen = false;
    topUp = { open: false, paidTo: '', endsTomorrow: false, error: '' };
    handoffOffer = null;
    closePermitForm();
    autoTiming = false;
    handoffVehicle = { ...EMPTY_VEHICLE };
    handoffFromScan = [];
    vehicleDraft = null;
    plateSecond = '';
    editing = false;
    confirmError = null;
    pending = null;
    ocr = null;
    ocrError = '';
    plateInput = '';
    result = null;
    evidence = null;
    cropUrl = '';
    variantCrops = [];
    viewer.close();
    dropFullFrame();
    stateChoice = null;
    frameUrl = '';
    urls.revokeAll();
    const next = remoteList;
    remoteList = undefined;
    if (next !== undefined && !takeRemoteList(next)) return;
    // 1.6.0: a plate opened from a patrol alert is done: back to the paused camera, then the next alert.
    if (alertHandoff && nativeActive) { alertHandoff = null; phase = 'live'; app.update(); void backToPatrol(); return; }
    // The result is gone: off its screen before the next plate opens or the scanner closes.
    if (reviewOnly) { phase = 'starting'; void reviewNext(); return; }
    if (typedNext && !camera.active) { phase = 'no_camera'; return; }
    if (!camera.active && hasPatrol()) { void reviewNext(); return; }
    phase = camera.active ? 'live' : 'no_camera';
    app.update();
  };

  /* ───────────────────────────── Capture ───────────────────────────── */

  /**
   * Android app: ML Kit reads `wide` (the guide plus a margin, so a plate not quite inside the box
   * is still read). Browser, or if ML Kit fails: Tesseract on the guide crop.
   */
  const runOcr = async (crop: HTMLCanvasElement, mode: 'line' | 'sparse', wide?: HTMLCanvasElement) => {
    try {
      if (hasNativeOcr()) {
        try {
          ocr = await recognisePlateNative(wide ?? crop);
        } catch (e) {
          void logDiag('ocr_fallback', { error: (e as Error).message });
          ocr = await recognisePlate(crop, mode);
        }
      } else {
        ocr = await recognisePlate(crop, mode);
      }
      // Tesseract reads only the tight plate crop, so any badge in it is on this vehicle. ML Kit
      // reads a wider area and has already tied its badge to the plate (makeNearPlate).
      if (!ocr.make && ocr.engine === 'tesseract') {
        const make = makeFromText(ocr.rawText, ocr.plate);
        if (make) ocr.make = make;
      }
      // Field test 2026-12-07 3.2, 3.3: the state format fix becomes primary (the reading as read
      // stays a variant), and a 7-character reading with a leading edge glyph offers its 6 characters.
      const st = resolveState(ocr.registrationState ?? '', areaStateOf(captureList ?? list, settings().defaultState)).state;
      const shown = reviewReadings(ocr.plate, ocr.candidates, st, ocr.rawText, await listedPlates());
      if (shown.plate !== ocr.plate) void logDiag('state_format', { state: st, read: ocr.plate, plate: shown.plate });
      ocr = { ...ocr, plate: shown.plate, candidates: withOqReadings(shown.plate, shown.candidates) };
      plateInput = ocr.plate;
    } catch (e) {
      console.error(e);
      ocrError = `Text recognition failed: ${(e as Error).message || 'unknown error'}. Enter the plate manually.`;
    }
  };

  const capture = async (manual = false) => {
    if (phase !== 'live') return;
    manualChain = manual ? 'photo' : null;
    manualCount = manual ? manualCount + 1 : 0;
    unlockAudio();
    const video = videoRef.value;
    const guide = guideRef.value;
    if (!video || !guide) return;
    phase = 'processing';
    ocrStatus = null;
    feedback('shutter', settings());
    app.update();
    try {
      const frame = camera.captureFrame();
      const selected = list ? structuredClone(list) : null;
      const metaPromise = captureMeta();
      const vr = video.getBoundingClientRect();
      const gr = guide.getBoundingClientRect();
      const guideRect = mapCoverRect(
        { x: gr.left - vr.left, y: gr.top - vr.top, width: gr.width, height: gr.height },
        { width: vr.width, height: vr.height },
        { width: frame.width, height: frame.height },
      );
      const crop = cropCanvas(frame, padRect(guideRect, 0.06, frame));
      const wide = hasNativeOcr() ? cropCanvas(frame, padRect(guideRect, 0.35, frame)) : undefined;
      cropUrl = crop.toDataURL('image/jpeg', 0.85);
      const meta = await metaPromise;
      captureList = selected ?? undefined;
      Object.assign(meta, captureContext(selected, meta.capturedAt, { fix: meta.location }));
      pending = { frame, crop, meta, plateBox: guideRect };
      if (!manual) await runOcr(crop, 'line', wide);
      void logDiag('capture', {
        surface: 'default',
        listId: selected?.id ?? null,
        manual,
        engine: manual ? null : (ocr?.engine ?? null),
        ocrMs: ocr?.durationMs ?? null,
        plate: ocr?.plate ?? '',
        candidates: ocr?.candidates ?? [],
        rawText: ocr?.rawText ?? '',
        zoom: camera.zoom,
        frameWidth: frame.width,
        frameHeight: frame.height,
        cropWidth: crop.width,
        cropHeight: crop.height,
        fix: fixInfo(meta.location, meta.capturedAt),
      });
      phase = 'confirm';
    } catch (e) {
      app.toast((e as Error).message || 'Capture failed.', 'error');
      phase = 'live';
    }
    app.update();
    if (phase === 'confirm') queueMicrotask(() => focusPlate(manual));
  };

  /** The plate box, with the keyboard up for a manual entry (it may open without a tap). */
  const focusPlate = (keyboard: boolean) => {
    if (disposed) return;
    plateInputRef.value?.focus();
    if (keyboard) void showSoftKeyboard();
  };

  const captureFromFile = async (file: File) => {
    if (closeExpired()) return;
    manualChain = null;
    manualCount = 0;
    unlockAudio();
    phase = 'processing';
    app.update();
    try {
      const selected = list ? structuredClone(list) : null;
      const metaPromise = cameraFileMeta(file);
      const frame = await fileToCanvas(file);
      const meta = await metaPromise;
      captureList = selected ?? undefined;
      Object.assign(meta, captureContext(selected, meta.capturedAt, { fix: meta.location }));
      pending = { frame, crop: frame, meta };
      frameUrl = urls.get(file);
      cropUrl = '';
      await runOcr(frame, 'sparse');
      // The whole photo was read, so the plate line's box is in frame pixels: the paint colour read.
      if (ocr?.box && pending?.frame === frame) pending.plateBox = ocr.box;
      void logDiag('capture', {
        surface: 'photo',
        listId: selected?.id ?? null,
        engine: ocr?.engine ?? null,
        ocrMs: ocr?.durationMs ?? null,
        plate: ocr?.plate ?? '',
        rawText: ocr?.rawText ?? '',
        frameWidth: frame.width,
        frameHeight: frame.height,
        fix: fixInfo(meta.location, meta.capturedAt),
      });
      phase = 'confirm';
    } catch (e) {
      app.toast(`Could not read image: ${(e as Error).message}`, 'error');
      if (!camera.active && hasPatrol()) { void reviewNext(); return; }
    phase = camera.active ? 'live' : 'no_camera';
    }
    app.update();
  };

  /** `auto`: opened by the result's next button, before the officer is at the next vehicle. */
  const typedCapture = async (auto = false) => {
    if (disposed || closeExpired()) return;
    const selected = list ? structuredClone(list) : null;
    manualChain = 'typed';
    manualCount += 1;
    phase = 'processing';
    app.update();
    const meta = await captureMeta();
    if (disposed) return;
    captureList = selected ?? undefined;
    pending = { frame: null, crop: null, meta: { ...meta, ...captureContext(selected, meta.capturedAt, { fix: meta.location }), timeSource: 'typed' } };
    typedStale = auto;
    typedRefresh = null;
    phase = 'confirm';
    app.update();
    queueMicrotask(() => focusPlate(true));
  };

  /** An entry opened ahead of time: its time and GPS are read again at the first key, or at Check. */
  let typedStale = false;
  let typedRefresh: Promise<void> | null = null;
  const refreshTypedMeta = (): Promise<void> | null => {
    if (!typedStale) return typedRefresh;
    typedStale = false;
    const p = pending;
    const selected = captureList ?? null;
    typedRefresh = (async () => {
      const meta = await captureMeta();
      if (disposed || pending !== p || !p) return;
      pending = { ...p, meta: { ...meta, ...captureContext(selected, meta.capturedAt, { fix: meta.location }), timeSource: 'typed' } };
      app.update();
    })();
    return typedRefresh;
  };

  /* ───────────────────────────── Check ───────────────────────────── */

  const ensureEvidence = async (plate: string): Promise<Evidence> => {
    // A capture reviewed from a run on another list belongs to the list it was captured on.
    const from = captureList ?? list;
    if (!pending || !from) throw new Error('No capture.');
    evidence ??= await buildEvidence(pending, plate, from, __APP_VERSION__);
    return evidence;
  };

  let seenExpiredPermit: ScanRecord['expiredPermit'];
  const makeRecord = async (
    plate: string,
    targetListId: string,
    outcome: ScanOutcome,
    observationId: string | null,
    extra: Partial<ScanRecord> = {},
    /** A re-sighting: make and colour are inherited from this first sighting (8 Dec item 3). */
    inherit?: { first: ScanRecord | undefined },
  ): Promise<ScanRecord> => {
    const ev = await ensureEvidence(plate);
    const p = pending!;
    const corrected = !!ocr && normalisePlate(ocr.plate) !== plate;
    // Make and paint colour, read apart from the plate, to pre-fill the infringement hand-off.
    let colour = paintColour.get(p);
    if (colour === undefined) paintColour.set(p, (colour = p.frame && p.plateBox ? vehicleColour(p.frame, p.plateBox) : ''));
    const st = reviewState();
    const id = extra.id ?? (captureId ??= uid());
    const readMake = reviewMake(id, plate);
    const auto = vehicleRead(readMake.make, colour, st.state, st.stateSource, readMake.source);
    const vehicle = inherit ? inheritFrom(inherit.first, auto) : auto ? { vehicleRead: auto } : {};
    const read = vehicle.vehicleRead;
    // OCR accuracy in the field: what was read against what the officer confirmed.
    const vc = fromPatrol && ocr ? variantCheck(ocr.candidates, plate) : undefined;
    void logDiag('record', { listId: targetListId, observationId, engine: ocr?.engine ?? null, ocrPlate: ocr?.plate ?? '', plate, corrected, outcome, make: read?.make ?? '', colour: read?.colour ?? '', state: read?.registrationState ?? '', stateSource: read?.stateSource ?? null,
      ...(fromPatrol && reviewing ? { captureScore: confidenceOf(reviewing).score, captureCorrected: normalisePlate(reviewing.s.plate) !== plate } : {}),
      ...(vc ? { variantsShown: vc.shown, variantChoice: vc.choice } : {}), ...(fromPatrol && reviewing?.votes ? { votes: reviewing.votes } : {}),
      // Positions line up only with a confirmed plate of the same length.
      ...(fromPatrol && reviewing?.tails && normalisePlate(reviewing.s.plate).length === plate.length ? { tails: reviewing.tails } : {}) });
    return {
      id,
      listId: targetListId,
      observationId,
      plate,
      key: plateKey(plate),
      ocrText: ocr?.rawText ?? '',
      captureMethod: p.frame ? undefined : 'typed',
      ocrPlate: ocr?.plate || undefined,
      plateCorrections: corrections.length ? [...corrections] : undefined,
      ocrEngine: ocr?.engine ?? null,
      ocrConfidence: ocr?.durationMs && ocr.engine === 'tesseract' ? ocr.confidence : null,
      corrected,
      outcome,
      meta: p.meta,
      image: ev.image,
      thumb: ev.thumb,
      sha256: ev.sha256,
      createdAt: Date.now(),
      ...(lookalikes.length ? { lookalikes: [...lookalikes] } : {}),
      ...vehicle,
      ...(vc ? { variantCheck: vc } : {}),
      ...(seenExpiredPermit && outcome !== 'hot_sighting' ? { expiredPermit: seenExpiredPermit } : {}),
      ...extra,
    };
  };

  /** Timings found at the shutter time that the sweep has closed since (see timingsAtShutter). */
  let closedSinceShutter = new Map<string, Pick<Observation, 'status' | 'closedAt'>>();

  const recordResighting = async (
    plate: string,
    d: Extract<Decision, { kind: 'timed_resighting' }>,
    extra: Partial<ScanRecord> = {},
  ): Promise<{ saved: ScanRecord; comparison: Comparison | null }> => {
    const obs = d.observation;
    const first = await getScan(obs.firstScanId);
    const saved = await makeRecord(plate, list!.id, d.overstay ? 'overstay' : 'within_allowance', obs.id, extra, { first });
    const updated: Observation = {
      ...obs,
      // A timing closed after the shutter stays closed: the re-sighting is added to it.
      ...(closedSinceShutter.get(obs.id) ?? {}),
      ...(lookalikes.some((link) => link.source === 'timed' && link.choice === 'same' && link.candidateId === obs.id) ? { linkedScanIds: [...(obs.linkedScanIds ?? []).filter((id) => id !== saved.id), saved.id] } : {}),
      lastScanId: saved.id,
      scanCount: obs.scanCount + (obs.lastScanId === saved.id ? 0 : 1),
      overstayFlaggedAt: d.overstay ? (obs.overstayFlaggedAt ?? saved.meta.capturedAt) : obs.overstayFlaggedAt,
    };
    await saveScan(saved, updated);
    // Field test 2026-12-07 6.4.
    if (d.overstay) void logDiag('overstay', { plate, listId: obs.listId, observationId: obs.id, scanId: saved.id, elapsedMs: d.elapsedMs, limitMinutes: obs.limitMinutes, restriction: obs.restrictionCode });
    return {
      saved,
      comparison: first
        ? { observation: updated, first, current: saved, elapsedMs: d.elapsedMs, remainingMs: d.remainingMs, overstay: d.overstay }
        : null,
    };
  };

  const recordNew = async (
    plate: string,
    l: TimedList,
    at: number,
    instance: NonNullable<ReturnType<typeof restrictionInForce>>,
    extra: Partial<ScanRecord> = {},
    concession?: 'disability',
  ) => {
    const obsId = uid();
    const saved = await makeRecord(plate, l.id, 'recorded', obsId, extra);
    const obs = newObservation({ id: obsId, list: l, plate, scanId: saved.id, at, instance, concession });
    await saveScan(saved, obs);
    void logDiag('timing_open', { plate, listId: l.id, observationId: obs.id, scanId: saved.id, restriction: obs.restrictionCode, limitMinutes: obs.limitMinutes, allowanceEndsAt: obs.allowanceEndsAt ?? null, windowEndsAt: obs.windowEndsAt });
    return saved;
  };

  /**
   * Patrol review: discard the capture from the intended list. It is kept, with its evidence
   * frame and metadata, in the global Dismissed list (Home → Dismissed) and starts no timing.
   */
  // Late variants can send a recorded exemption back to review. Keep the
  // evidence but sync the superseded outcome for both Check and Dismiss.
  const retirePermitAtRead = async (plate: string, rt: Rt | undefined = fromPatrol ? reviewing?.rt : undefined) => {
    if (!rt?.permit) return;
    const { scanId } = rt.permit;
    const prior = await getScan(scanId);
    if (prior) await saveScan({ ...prior, outcome: 'reviewed', supersededAtReview: true });
    rt.permit = undefined;
    if (!prior) await reviewed(scanId);
    void logDiag('permit_at_read_superseded', { plate, read: prior?.plate ?? '', scanId, same: !!prior && plateKey(prior.plate) === plateKey(plate) });
  };

  const dismiss = async () => {
    const from = captureList ?? list;
    if (!pending || !from || phase !== 'confirm') return;
    const plate = normalisePlate(plateInput);
    // Officer safety: a hot-list plate is never dismissed without a second look.
    const hot = plate ? (await getHotLists()).find(h => h.entries.some(e => plateKey(e.plate) === plateKey(plate))) : undefined;
    if (hot && !(await app.confirm({
      title: 'Hot list plate',
      status: statusPill('hot_sighting', 'Hot list'),
      body: `${plate} is on the hot list “${hot.name}”. Dismiss it anyway?`,
      confirmLabel: 'Dismiss',
      cancelLabel: 'Keep reviewing',
      danger: true,
    }))) return;
    phase = 'saving';
    app.update();
    try {
      const ev = await ensureEvidence(plate || '—');
      await saveDismissed({
        id: uid(),
        plate,
        ocrText: ocr?.rawText ?? '',
        ocrEngine: ocr?.engine ?? null,
        intendedListId: from.id,
        intendedListName: from.name,
        meta: pending.meta,
        image: ev.image,
        thumb: ev.thumb,
        sha256: ev.sha256,
        createdAt: Date.now(),
      });
      await retirePermitAtRead(plate);
      // 1.6.0 Q4: a capture dismissed at review leaves no timing started at the read.
      const auto = fromPatrol ? reviewing?.rt?.auto : undefined;
      if (auto) {
        reviewing!.rt!.auto = undefined;
        await voidAutoTiming(auto, 'dismissed');
      }
      // Owner decision 2026-12-06: not captured again near here for the rest of the session.
      // Officer safety: a hot-list plate is never suppressed, even once dismissed.
      if (!hot) {
        sessionDismissed.add(plate, pending.meta.location);
        if (ocr?.plate && plateKey(ocr.plate) !== plateKey(plate)) sessionDismissed.add(ocr.plate, pending.meta.location);
      }
      // Which readings officers throw away: the false-capture rate for the next field test.
      void logDiag('dismiss', { engine: ocr?.engine ?? null, ocrPlate: ocr?.plate ?? '', plate, listId: from.id });
      app.toast(`${plate || 'Capture'} dismissed`, 'info');
    } catch (e) {
      phase = 'confirm';
      confirmError = { title: 'Could not dismiss this capture', body: (e as Error).message };
      app.update();
      return;
    }
    resetToLive();
  };

  /**
   * What stops Check right now (WS3 3.1, 26g.4): Check stays disabled while one stands and the
   * banner says why; Dismiss aborts the capture and goes to the next scan.
   */
  const checkBlock = (): { title: string; body: string; field?: 'plate' } | null => {
    if (!pending) return null;
    if (!isValidPlate(normalisePlate(plateInput))) return { title: 'Enter a valid number plate', body: 'Letters and digits only.', field: 'plate' };
    if (settings().requireLocation && !pending.meta.location) return { title: 'GPS fix required', body: 'Retake with a GPS fix, or Dismiss.' };
    return null;
  };

  const check = async () => {
    if (!pending || !list || phase !== 'confirm') return;
    const refreshing = refreshTypedMeta();
    if (refreshing) {
      await refreshing;
      typedRefresh = null;
      if (disposed || !pending || phase !== 'confirm') return;
    }
    const plate = normalisePlate(plateInput);
    const blockedBy = checkBlock();
    if (blockedBy) {
      confirmError = blockedBy;
      app.update();
      if (blockedBy.field === 'plate') plateInputRef.value?.focus();
      return;
    }
    confirmError = null;
    phase = 'saving';
    app.update();
    const checkStartedAt = Date.now();
    try {
      const l = captureList ?? list;
      logPlateCorrection(plate);
      mergeTyped(plate);
      list = l;
      // 1.6.0 Q4: the timing started at the read stands when the plate is confirmed as read; a
      // corrected plate (or a hot-list plate) closes it and is checked afresh.
      await retirePermitAtRead(plate);
      const auto = fromPatrol ? reviewing?.rt?.auto : undefined;
      let readTimingVoided = false;
      if (auto) {
        reviewing!.rt!.auto = undefined;
        if (plateKey(plate) === plateKey(auto.plate) && await showAutoTiming(auto, plate)) {
          phase = 'result';
          manualOpen = false;
          void autoLookup();
          feedback('ok', settings());
          app.update();
          window.scrollTo(0, 0);
          return;
        }
        readTimingVoided = await voidAutoTiming(auto, 'plate_corrected');
      }
      // Evaluate against the shutter time, not the moment the officer pressed "Check".
      const at = pending.meta.capturedAt;
      const [hotLists, allowLists, shutter, flags] = await Promise.all([
        getHotLists(),
        getAllowLists(),
        // Running timings, dismissed ones (an alert dismissed earlier this period exempts), and
        // timings the sweep closed after the shutter (still running when this was captured).
        l.type === 'timed' ? getAllObservations().then((os) => timingsAtShutter(os, at)) : Promise.resolve({ observations: [] as Observation[], stored: new Map() }),
        l.type === 'timed' || l.type === 'permit_zone' ? getFlags() : Promise.resolve([]),
      ]);
      const observations = shutter.observations;
      closedSinceShutter = shutter.stored;
      const res = evaluate({ at, plate, list: l, hotLists, allowLists, observations, flags, position: { fix: pending.meta.location, answers: sectionAnswers } });
      // A corrected plate is checked afresh here; log it (field diagnostics 20 Dec 2026).
      const recheck = recheckDiag({ ocr, plate, listId: l.id, decision: res.decision.kind, hotHits: res.hotHits.length,
        readTimingVoided, latencyMs: Date.now() - checkStartedAt });
      if (recheck) void logDiag('rt_recheck', recheck);
      // WS3 4.1: an expired permit shown here makes this scan an alert (Alerts / history).
      seenExpiredPermit = expiredPermitOf(res.decision);
      /* Look-alikes routed by source (WF-S28): hot list → permit → timed. */
      // 1. Hot list: never dropped; the officer confirms or rejects each candidate first.
      for (const h of res.hotHits) if (h.strength === 'possible' && hotConfirmed.has(h.entry.id)) h.strength = 'exact';
      res.hotHits = res.hotHits.filter((h) => h.strength === 'exact' || !hotDeclined.has(h.entry.id));
      const openHot = hotLookalikes(plate, hotLists).filter((x) => !hotConfirmed.has(x.entry.id) && !hotDeclined.has(x.entry.id));
      if (openHot.length) {
        lookalikePrompt = { kind: 'hot', items: openHot };
        phase = 'confirm';
        feedback('alarm', settings());
        app.update();
        return;
      }
      if (l.type === 'hot' && res.decision.kind === 'hot_match' && !res.hotHits.some((h) => h.list.id === l.id)) res.decision = { kind: 'hot_none' };
      // Officer safety (owner 25/11/2026): the blocking pop-up as soon as the match is certain, before
      // anything is written, so a storage failure (photos filling the handset) can never hold it back.
      const exactHot = res.hotHits.filter((h) => h.strength === 'exact');
      const freshHot = exactHot.filter((h) => !hotAlerted.has(h.entry.id)).map((h) => ({ h, scanId: uid() }));
      if (freshHot.length) {
        const answered = openHotAlert({
          hits: freshHot.map(({ h, scanId }) => ({ list: h.list, entry: h.entry, scanId })),
          at,
          location: fixOf(pending.meta.location),
          where: { listId: l.id, listName: l.name, ...(l.type === 'timed' && l.displayId ? { displayId: l.displayId } : {}) },
        });
        for (const { h, scanId } of freshHot) hotAlerted.set(h.entry.id, { answered, scanId });
      }
      // 2. Permit: a similar permit plate never exempts; the officer checks the displayed permit.
      const byPlace = res.decision.kind === 'section_ask' || res.decision.kind === 'section_zone';
      const openPermit = (l.type === 'timed' || l.type === 'permit_zone') && !permitDecided && !byPlace ? permitLookalikes(plate, l, allowLists) : [];
      if (openPermit.length) {
        lookalikePrompt = { kind: 'permit', items: openPermit };
        phase = 'confirm';
        feedback('warn', settings());
        app.update();
        return;
      }
      // 3. Timed: the engine returns timed_possible → "Possible earlier sighting" (no sheet first).
      // The near-match sheet (26e) stays only for a selected allow list.
      const allowNear = l.type === 'allow' ? l.entries.filter((e) => comparePlates(plate, e.plate) === 'possible').map((e) => `${e.plate} · ${l.name}`) : [];
      if (allowNear.length && dismissed !== plate) {
        suggestions = [...new Set(allowNear)];
        phase = 'confirm';
        app.update();
        return;
      }
      if (dismissed === plate && res.decision.kind === 'allow_none') res.decision.possible = [];
      await expireObservations(res.expireObservationIds, at);

      let saved: ScanRecord | null = null;
      let comparison: Comparison | null = null;
      let possibleFirsts = new Map<string, ScanRecord>();

      // Officer-safety evidence: record exact hot-list sightings.
      const hotScanIds: Record<string, string> = {};
      for (const hit of exactHot) {
        const id = hotAlerted.get(hit.entry.id)?.scanId ?? uid();
        hotScanIds[hit.entry.id] = id;
        try {
          const rec = await makeRecord(plate, hit.list.id, 'hot_sighting', null, { id });
          await saveScan(rec);
          // The hit was reported before this photo existed: queue its upload now it is saved.
          if (backendConfigured()) void queueEvidence(id).catch(() => undefined);
          if (hit.list.id === l.id) saved = rec;
        } catch (e) {
          // The pop-up is already up and the hit reported; only the photo record is missing.
          app.toast(`Hot-list photo not saved: ${(e as Error).message}`, 'error');
        }
      }

      // Too close to the end of a section to tell: nothing is recorded or timed until the officer says.
      if (res.decision.kind === 'section_ask') {
        sectionPrompt = res.decision.ask;
        phase = 'confirm';
        feedback('warn', settings());
        app.update();
        return;
      }
      await lookElsewhere(l, plate, at);
      const d = holdElsewhere(holdFirst(res.decision));
      // 2.2: never within_allowance against a record made from a capture of this same car.
      const sameCar = recordOfSameCar(d);
      if (sameCar) {
        void logDiag('dedup', { action: 'typed_merge', plate: plateKey(plate), keptScanId: sameCar.scanId, droppedAt: at, link: 'typed' });
        app.toast(`Same car as ${plate} · merged.`, 'info');
        resetToLive();
        return;
      }
      // Field test 2026-12-08 1.2: a rescan before the allowance ends asks first (Wait records nothing).
      // Not for a hot-list vehicle: its officer-safety result is never held back.
      const early = l.type === 'timed' && !tooEarlyRecord && !exactHot.length ? tooEarlyRemainingMs(d) : null;
      if (early !== null) {
        tooEarlyPrompt = { plate, remainingMs: early };
        phase = 'confirm';
        feedback('warn', settings());
        app.update();
        return;
      }
      // Owner 15/12/2026: a valid permit that applies here is recorded now; no permit pop-up.
      const outright = !res.hotHits.length && (l.type === 'timed' || l.type === 'permit_zone') && (d.kind === 'timed_permit' || d.kind === 'zone_permits')
        ? outrightPermit(d, (h) => rpAddressMatch(h)?.status === 'at_address')
        : null;
      let decided: Decision = d;
      // A timed kerb that is a permit zone at this time ("PZ at all other times") is checked like a
      // permit zone: no timer.
      if (outright) {
        saved = await makeRecord(plate, l.id, 'permit_valid', null, { exemption: permitExemption(outright, d.kind === 'timed_permit' ? rpAddressMatch(outright) : null) });
        await saveScan(saved);
        decided = { kind: 'timed_exempt', hit: outright };
        void logDiag('permit_auto', { plate, listId: l.id, scanId: saved.id, permitNo: outright.entry.permitNo, basis: outright.basis ?? null, permitList: outright.list.id });
      } else if (l.type === 'timed' && d.kind !== 'zone_permits' && d.kind !== 'permit_unconfirmed') {
        const applied = await applyTimed(plate, l, at, d);
        if (applied.saved) saved = applied.saved;
        ({ comparison, possibleFirsts } = applied);
      } else if (d.kind === 'permit_unconfirmed') {
        saved = await makeRecord(plate, l.id, 'permit_unconfirmed', null);
        await saveScan(saved);
      } else if (!saved && d.kind !== 'zone_permits') {
        saved = await makeRecord(plate, l.id, 'reviewed', null);
        await saveScan(saved);
      }
      dismissOpen = false;
      if (fromPatrol && reviewing && saved) patrolRecords.push({ scanId: saved.id, candidate: { ...asCandidate(reviewing), plate } });

      const observation = saved?.observationId && decided.kind === 'timed_new' ? await getObservation(saved.observationId) : undefined;
      result = await elsewhereOf({ plate, observation, decision: decided, hotHits: res.hotHits, comparison, saved, possibleFirsts, hotScanIds });
      phase = 'result';
      manualOpen = false;
      void autoLookup();
      // The officer's answer to the pop-up (opened above) is shown on the result.
      const answers = [...new Set(exactHot.map((h) => hotAlerted.get(h.entry.id)?.answered).filter((a): a is Promise<HotListEvent[]> => !!a))];
      if (answers.length) {
        const opened = result;
        void Promise.all(answers).then((all) => {
          // Same check (later updates such as the payment lookup keep its hotScanIds object).
          if (result && result.hotScanIds === opened.hotScanIds) result = { ...result, hotAcks: all.flat() };
          app.update();
        });
      }
      const s = settings();
      if (res.hotHits.length) feedback('alarm', s);
      else if (decided.kind === 'timed_resighting') feedback(decided.overstay ? 'warn' : 'info', s);
      else if (decided.kind === 'timed_possible' || decided.kind === 'timed_permit' || decided.kind === 'zone_permits' || decided.kind === 'permit_unconfirmed' || decided.kind === 'timed_flag_check' || decided.kind === 'red_sign') feedback('warn', s);
      else feedback('ok', s);
    } catch (e) {
      console.error(e);
      confirmError = { title: 'Check failed', body: `${(e as Error).message} The capture is kept: check again or retake.` };
      phase = 'confirm';
    }
    app.update();
    window.scrollTo(0, 0);
  };

  /**
   * Field test 2026-12-07 item 2.2 (owner): a plate typed for a patrol capture that matches another
   * queued capture of the same car (window and radius) merges that capture into this one record and
   * drops it from the queue.
   */
  const mergeTyped = (plate: string) => {
    const item = reviewing;
    if (!fromPatrol || !item || plateKey(plate) === plateKey(item.s.plate)) return;
    const hits = typedMerge(queue.map(asCandidate), asCandidate(item), plate, undefined, isHot);
    for (const i of [...hits].reverse()) {
      const dropped = queue.splice(i, 1)[0]!;
      traces.merge(item, dropped);
      for (const v of dropped.variantFrames) void patrol.release({path:v.path});
      mergeQueued(item, { ...dropped, variantFrames: [] }, { action: 'typed_merge', typed: plateKey(plate) });
    }
  };

  /**
   * 2.2 backstop: the typed plate's car was already recorded from another capture of this patrol
   * (reviewed first): a re-sighting within the allowance against that record is the same car.
   */
  const recordOfSameCar = (d: Decision) =>
    fromPatrol && reviewing && d.kind === 'timed_resighting' && !d.overstay
      ? sameCarRecord(patrolRecords, asCandidate(reviewing), [d.observation.firstScanId, d.observation.lastScanId])
      : undefined;

  /**
   * Record a timed-list decision. Pop-up decisions (permit held, known vehicle) record nothing
   * until the officer chooses; `extra` carries that choice onto the record.
   */
  /**
   * A first sighting where no payment is required waits for Proceed (timing) or Dismiss (a reason)
   * in Single mode or with the camera; Multi patrol captures are timed straight away (owner
   * direction 30/11/2026). Paid spaces are timed at once: the payment check and 702 rest on it.
   */
  const holdFirst = (d: Decision): Decision =>
    d.kind === 'timed_new' && !isNoParking(d) && !autoTiming && !d.instance.restriction.paymentOnly && !isPaidSpace() ? { kind: 'timed_proceed', then: d } : d;

  const applyTimed = async (
    plate: string,
    l: TimedList,
    at: number,
    d: Decision,
    extra: Partial<ScanRecord> = {},
  ): Promise<{ saved: ScanRecord | null; comparison: Comparison | null; possibleFirsts: Map<string, ScanRecord> }> => {
    let saved: ScanRecord | null = null;
    let comparison: Comparison | null = null;
    const possibleFirsts = new Map<string, ScanRecord>();
    switch (d.kind) {
      case 'timed_exempt':
        // Evidence that the permit vehicle was seen here; no allowance clock is started.
        saved = await makeRecord(plate, l.id, 'permit_valid', null, extra);
        await saveScan(saved);
        break;
      case 'timed_flag_exempt':
        saved = await makeRecord(plate, l.id, 'flag_confirmed', null, { flagCheck: { kind: d.flag.kind, result: 'confirmed' }, ...extra });
        await saveScan(saved);
        break;
      case 'timed_dismissed':
        saved = await makeRecord(plate, l.id, 'permit_valid', null, { exemption: { by: 'dismissed_earlier', reason: d.reason }, ...extra });
        await saveScan(saved);
        break;
      case 'timed_not_in_force':
      // A bus, taxi or works zone: recorded only.
      case 'section_zone':
      // Clearway or No Stopping: the sign is kept on the scan (`meta.restriction`).
      case 'red_sign':
        saved = await makeRecord(plate, l.id, 'reviewed', null, extra);
        await saveScan(saved);
        break;
      case 'timed_new':
        saved = await recordNew(plate, l, at, d.instance, extra, d.concession);
        break;
      case 'timed_proceed':
        // Not timed yet: the sighting is kept; Proceed starts the timing on this record.
        saved = await makeRecord(plate, l.id, 'reviewed', null, { ...extra, timingHeld: true });
        await saveScan(saved);
        break;
      case 'timed_resighting':
        ({ saved, comparison } = await recordResighting(plate, d, extra));
        break;
      case 'timed_possible':
        for (const o of d.candidates) {
          const s = await getScan(o.firstScanId);
          if (s) possibleFirsts.set(o.id, s);
        }
        break;
      default:
        break;
    }
    return { saved, comparison, possibleFirsts };
  };

  /**
   * WF-S27 27h as amended by the field test of 2026-12-07 (1.1, 1.2): the plate's running timings on
   * another segment are shown as "Seen elsewhere". They stay open; only the officer's Confirm closes
   * them. Looked up once per scan.
   */
  const elsewhereOf = async (r: ResultState): Promise<ResultState> => {
    const s = r.saved;
    if (!s || !list || s.listId !== list.id || (list.type !== 'timed' && list.type !== 'permit_zone' && !isNoList(list.id)) || r.elsewhere) return r;
    const active = await getAllActiveObservations();
    const open = (isNoList(list.id) ? openTimings(active, s.key, s.meta.capturedAt)
      : seenElsewhere(active, s.key, { listId: list.id, location: s.meta.timingLocation }, s.meta.capturedAt))
      .filter((o) => o.id !== s.observationId);
    if (!open.length) return r;
    const elsewhere = await Promise.all(open.map(async (o) => {
      const l = await getList(o.listId);
      const segment = (await getScan(o.firstScanId))?.meta.segment ?? (l?.type === 'timed' ? l.segment : undefined);
      return { id: o.id, listName: l?.name ?? 'another list', segment: segment ? defaultListName(segment) : l?.name ?? 'another segment', startedAt: o.startedAt };
    }));
    void logDiag('seen_elsewhere', { plate: s.plate, listId: list.id, open: open.length });
    return { ...r, elsewhere };
  };

  /**
   * Before a timing starts here: the plate's running timings on another segment (1.2). While any
   * stands, a new timing waits for the officer's Confirm (patrol captures too).
   */
  let elsewhereOpen = false;
  const lookElsewhere = async (l: PlateList, plate: string, at: number) => {
    elsewhereOpen = (l.type === 'timed' || l.type === 'permit_zone')
      && seenElsewhere(await getAllActiveObservations(), plateKey(plate), { listId: l.id, location: pending?.meta.timingLocation }, at).length > 0;
  };
  const holdElsewhere = (d: Decision): Decision =>
    d.kind === 'timed_new' && !isNoParking(d) && elsewhereOpen ? { kind: 'timed_proceed', then: d } : d;

  /**
   * A dismissal that closes the timing (permit displayed, emergency vehicle): no further offence on
   * this result. Disability (2 × allowance) and ticket (payment only) keep the timing, so an
   * overstay (701) is still offered.
   */
  const closedByDismissal = (r: ResultState): boolean => dismissalEndsAlert(r.dismissedReason);

  /** A first sighting whose timing waits for the officer (Proceed, or Confirm on "Seen elsewhere"). */
  const timingHeld = (r: ResultState): boolean => r.decision.kind === 'timed_proceed' && !closedByDismissal(r);

  /** Confirm "Seen elsewhere": close the earlier timings and, if one was held, start the timing here. */
  const confirmElsewhere = () => saveDecision(async (r, at) => {
    if (!r.elsewhere?.length || r.elsewhereConfirmed || !r.saved) return r;
    let next: ResultState = r;
    let start: { scan: ScanRecord; observation: Observation } | undefined;
    const d = r.decision;
    // A ticket or disability dismissal keeps the held timing (disability: 2 × allowance); it starts here.
    if (d.kind === 'timed_proceed' && timingHeld(r) && list?.type === 'timed') {
      const obsId = uid();
      const { alertDismissal, exemption, flagCheck } = r.saved;
      const scan = await makeRecord(r.plate, list.id, 'recorded', obsId, {
        timingHeld: undefined,
        ...(alertDismissal ? { alertDismissal } : {}), ...(exemption ? { exemption } : {}), ...(flagCheck ? { flagCheck } : {}),
      });
      const observation = newObservation({ id: obsId, list, plate: r.plate, scanId: scan.id, at, instance: d.then.instance, concession: d.then.concession, paymentWaived: r.heldWaiver });
      start = { scan, observation };
      next = { ...r, decision: d.then, saved: scan, observation };
    }
    const closed = await confirmSeenElsewhere({ closeIds: r.elsewhere.map((e) => e.id), at, scanId: next.saved!.id, ...(start ? { start } : {}) });
    elsewhereOpen = false;
    void logDiag('timing_close', { reason: 'seen_elsewhere_confirmed', plate: r.plate, listId: r.saved.listId, closed: closed.map((o) => ({ id: o.id, listId: o.listId })) });
    if (start) void logDiag('timing_open', { plate: r.plate, listId: start.scan.listId, observationId: start.observation.id, scanId: start.scan.id });
    return { ...next, elsewhereConfirmed: true };
  });

  /** "Seen elsewhere" (amber, the officer confirms) or, once confirmed, "Earlier timing closed" (grey). */
  const elsewhereBanner = (r: ResultState): TemplateResult | typeof nothing => {
    if (!r.elsewhere?.length) return nothing;
    const where = html`Seen elsewhere: ${r.elsewhere.map((c, i) => html`${i ? '; ' : ''}<span class="font-semibold">${c.segment}</span> <span class="font-plate">${formatClock(c.startedAt)}</span>`)}`;
    if (r.elsewhereConfirmed)
      return html`<section class="rounded-md border border-neutral-300 bg-surface p-4 shadow-sm" data-testid="closed-elsewhere">
        ${statusPill('not_in_force', 'Earlier timing closed')}
        <p class="mt-2 text-sm text-neutral-800 wrap-anywhere">${where}</p>
        <a class="link mt-1 inline-block text-sm" href="#/plate/${encodeURIComponent(r.plate)}" data-testid="plate-history-link">Plate history</a>
      </section>`;
    // With no list the place is not a known segment, so the vehicle may not have moved: nothing is closed from here.
    if (isNoList(r.saved?.listId))
      return html`<section class="rounded-md border-2 ${TONE_PANEL.pending} p-4" data-testid="open-timings">
        ${statusPill('timing', 'Open timing')}
        ${r.elsewhere.map((c) => html`<p class="mt-2 text-sm text-neutral-800 wrap-anywhere"><span class="font-semibold">${c.segment}</span> · since <span class="font-plate">${formatClock(c.startedAt)}</span></p>`)}
        <p class="mt-1 text-sm text-neutral-700">Still running. Scan it on that segment to act on it.</p>
        <a class="link mt-2 inline-block text-sm" href="#/plate/${encodeURIComponent(r.plate)}" data-testid="plate-history-link">Plate history</a>
      </section>`;
    const held = timingHeld(r);
    return html`<section class="rounded-md border-2 ${TONE_PANEL.pending} p-4" data-testid="seen-elsewhere">
      ${statusPill('verify', 'Seen elsewhere')}
      <p class="mt-2 text-sm text-neutral-800 wrap-anywhere">${where}</p>
      <p class="mt-1 text-sm text-neutral-700">The earlier timing stays open until you confirm this is the same vehicle${held ? ' and it has moved here' : ''}.</p>
      <button type="button" class="btn-primary mt-3 w-full" data-testid="confirm-elsewhere" ?disabled=${phase === 'saving'} @click=${() => void confirmElsewhere()}>${icon('check')} ${held ? 'Confirm: close earlier timing, start here' : 'Confirm: close earlier timing'}</button>
      <a class="link mt-2 inline-block text-sm" href="#/plate/${encodeURIComponent(r.plate)}" data-testid="plate-history-link">Plate history</a>
    </section>`;
  };

  /** Run an officer decision on the result screen, keeping the result if saving fails. */
  const saveDecision = async (fn: (r: ResultState, at: number) => Promise<ResultState>) => {
    if (!result || !pending || phase === 'saving') return;
    const r = result;
    phase = 'saving';
    app.update();
    try {
      result = await elsewhereOf(await fn(r, pending.meta.capturedAt));
      void autoLookup();
      const d = result.decision;
      const s = settings();
      if (d.kind === 'timed_resighting') feedback(d.overstay ? 'warn' : 'info', s);
      else if (d.kind === 'timed_possible' || d.kind === 'timed_permit' || d.kind === 'zone_permits' || d.kind === 'permit_unconfirmed' || d.kind === 'timed_flag_check') feedback('warn', s);
      else feedback('ok', s);
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    }
    phase = 'result';
    app.update();
  };

  const decide = (fn: (r: ResultState, l: TimedList, at: number) => Promise<ResultState>) => {
    const l = list;
    if (l?.type === 'timed') return saveDecision((r, at) => fn(r, l, at));
  };

  /**
   * A resident permit (RP) applies outside its registered address only (owner direction
   * 9/12/2026): the scan's GPS fix is matched to the address point. Null when not an RP hit.
   */
  const rpAddressMatch = (hit: PermitHit): AddressMatch | null =>
    rpAddressMatchAt(hit, pending?.meta.location, pending?.meta.locationAgeMs, list);

  /** As rpAddressMatch, for a capture not open on the screen (a patrol read). */
  const rpAddressMatchAt = (hit: PermitHit, location: GeoFix | null | undefined, age: number | null | undefined, l: PlateList | null | undefined): AddressMatch | null => {
    if (hit.validity !== 'valid' || hit.scope !== 'applies' || hit.basis !== 'RP') return null;
    // Package 9: the reason no address point could be used is kept (no address, no segment, directory not loaded).
    return resolvePermitAddress({ address: hit.entry.address, council: hit.entry.council?.code, list: l, directory: melbourneAddresses, fix: location, ageMs: age });
  };

  /** `m`: the RP address match, where an RP is checked against its address (a timed kerb). */
  const permitExemption = (hit: PermitHit, m: AddressMatch | null = null): NonNullable<ScanRecord['exemption']> => {
    const address = m ? (m.status === 'at_address' ? ` · address auto ${m.distanceM} m ±${m.accuracyM} m${m.source ? ' · Melbourne street address directory' : ''}` : ` · address visual (${m.reason})`) : '';
    if (m) void logDiag('permit_address', { status: m.status, ...(m.status === 'confirm' ? { reason: m.reason } : {}), path: (m as { path?: string }).path ?? null, distanceM: m.distanceM ?? null, accuracyM: m.accuracyM ?? null });
    return {
      by: 'permit',
      permitNo: hit.entry.permitNo,
      listName: hit.list.name,
      status: `${hit.validity} · ${hit.scope}${hit.basis ? ` · ${hit.basis}` : ''}${address}`,
    };
  };

  const finishZoneCheck = (hit?: PermitHit) => saveDecision(async (r) => {
    if ((list?.type !== 'permit_zone' && list?.type !== 'timed') || r.decision.kind !== 'zone_permits') return r;
    if (hit && (!r.decision.hits.includes(hit) || hit.validity !== 'valid' || hit.scope !== 'applies')) return r;
    const extra = hit ? { exemption: permitExemption(hit) } : {};
    const saved = await makeRecord(r.plate, list.id, hit ? 'permit_valid' : 'permit_unconfirmed', null, extra);
    await saveScan(saved);
    return { ...r, decision: hit ? { kind: 'timed_exempt', hit } : { kind: 'permit_unconfirmed', ...(r.decision.tag ? { tag: r.decision.tag } : {}) }, saved };
  });

  /** Whether the officer can confirm this permit at the vehicle (owner 27/12/2026). */
  const canConfirmPermit = (hit: PermitHit): ReturnType<typeof officerConfirmable> => {
    const zone = permitZoneOf(list);
    return zone && pending ? officerConfirmable(hit, zone, pending.meta.capturedAt) : null;
  };

  /** Permit sheet, permit zone: the officer checked the permit and it is valid here. The record says it was confirmed by hand. */
  const confirmPermitHere = (hit: PermitHit) => saveDecision(async (r) => {
    if (!list || r.decision.kind !== 'zone_permits' || !r.decision.hits.includes(hit) || !canConfirmPermit(hit)) return r;
    const exemption = permitExemption(hit);
    const saved = await makeRecord(r.plate, list.id, 'permit_valid', null, { exemption: { ...exemption, ...(exemption.by === 'permit' ? { status: `confirmed by officer · ${exemption.status}` } : {}) } as typeof exemption });
    await saveScan(saved);
    sessionPermitDisplayed.add(saved.listId, saved.plate, saved.meta.capturedAt);
    void logDiag('permit_confirmed_by_officer', { plate: saved.plate, scanId: saved.id, listId: saved.listId, validity: hit.validity, scope: hit.scope });
    return { ...r, decision: { kind: 'timed_exempt', hit }, saved };
  });

  /** Permit sheet, permit zone: a visitor permit is displayed. Kept as unconfirmed, with the 728 flag dismissed. */
  const visitorPermitOnSheet = () => saveDecision(async (r) => {
    if (!list || r.decision.kind !== 'zone_permits') return r;
    const read = await makeRecord(r.plate, list.id, 'permit_unconfirmed', null, {});
    const saved = permitZoneDismissal({ scan: read, reason: 'visitor_permit', at: Date.now(), officerNumber: officerNumber(settings().officerNumber) });
    await saveScan(saved);
    sessionPermitDisplayed.add(saved.listId, saved.plate, saved.meta.capturedAt);
    void logDiag('permit_zone_dismissed', { plate: saved.plate, reason: 'visitor_permit', scanId: saved.id, listId: saved.listId });
    const visitor = await tagVisitor(saved, list);
    return { ...r, decision: { kind: 'permit_unconfirmed' }, saved, dismissedReason: 'visitor_permit', ...(visitor ? { visitor } : {}) };
  });

  /** Continue with the timing behind a pop-up (permit not exempting here / known vehicle not confirmed). */
  const continueTiming = async (r: ResultState, l: TimedList, at: number, then: Decision, extra: Partial<ScanRecord> = {}) => {
    // 1.2: a timing elsewhere still open holds a new timing here for the officer's Confirm.
    const next = holdElsewhere(then);
    const applied = await applyTimed(r.plate, l, at, next, extra);
    const id = applied.saved?.observationId;
    return { ...r, decision: next, ...applied, saved: applied.saved ?? r.saved, observation: id ? await getObservation(id) : undefined };
  };

  /** Permit pop-up: holding this permit here makes the vehicle exempt. */
  const acceptPermit = (hit: PermitHit) =>
    decide((r, l, at) => {
      const next: Decision = { kind: 'timed_exempt', hit };
      return continueTiming(r, l, at, next, { exemption: permitExemption(hit, rpAddressMatch(hit)) });
    });

  /**
   * FS permit in a paid foreshore space: no payment required, time limits apply. The vehicle is
   * timed as usual; the timing is marked so no payment check is asked and 702 is never offered.
   */
  const acceptForeshore = (hit: PermitHit) =>
    decide(async (r, l, at) => {
      if (r.decision.kind !== 'timed_permit') return r;
      const next = await continueTiming(r, l, at, r.decision.then, { exemption: { by: 'permit', permitNo: hit.entry.permitNo, listName: hit.list.name, status: 'valid · payment_only · FS' } });
      const obsId = next.saved?.observationId;
      const obs = obsId ? await getObservation(obsId) : undefined;
      // Held for "Seen elsewhere": the waiver goes on the timing when Confirm starts it.
      if (!obs) return next.decision.kind === 'timed_proceed' ? { ...next, heldWaiver: 'foreshore' } : next;
      const waived: Observation = { ...obs, paymentWaived: 'foreshore' };
      await putObservation(waived);
      return next.comparison ? { ...next, comparison: { ...next.comparison, observation: waived } } : { ...next, observation: waived };
    });

  /** Permit pop-up: Proceed — the permit does not exempt here; on to the payment check and timing. */
  const declinePermit = () =>
    decide((r, l, at) => (r.decision.kind === 'timed_permit' ? continueTiming(r, l, at, holdFirst(r.decision.then)) : Promise.resolve(r)));

  /** First sighting held for the officer: Proceed starts the timing on the saved sighting. */
  const proceedTiming = () =>
    decide((r, l, at) => (timingHeld(r) && r.decision.kind === 'timed_proceed' && !(r.elsewhere?.length && !r.elsewhereConfirmed) ? continueTiming(r, l, at, r.decision.then) : Promise.resolve(r)));

  /** Known vehicle confirmed at the vehicle check: tag stays, recorded, no timer. */
  const confirmKnownVehicle = () =>
    decide(async (r, l, at) => {
      if (r.decision.kind !== 'timed_flag_check') return r;
      const flag = confirmFlag(r.decision.flag, at);
      await putConfirmedFlag(flag);
      // Emergency: recorded, no timer. Disability: timed against twice the allowance.
      return continueTiming(r, l, at, r.decision.confirmed, { flagCheck: { kind: flag.kind, result: 'confirmed' } });
    });

  /** Known vehicle not confirmed: tag removed, recorded, timer applied. */
  const dismissKnownVehicle = () =>
    decide(async (r, l, at) => {
      if (r.decision.kind !== 'timed_flag_check') return r;
      const { flag, then } = r.decision;
      if (!await deleteFlag(flag.key, 'not_confirmed', flag)) {
        // Another tag took its place while this one was shown: that one is still to be checked.
        const now = (await getFlags()).find((f) => f.key === flag.key && flagApplies(f, l, at));
        if (now) { app.toast('Tag changed · check again.', 'warn'); return { ...r, decision: flagCheck(now, then, l, at) }; }
      }
      return continueTiming(r, l, at, holdFirst(then), { flagCheck: { kind: flag.kind, result: 'removed' } });
    });

  /** Where a displayed resident permit applies, for its plate tag: the kerb's council and area, and street. */
  const permitTagWhere = (l: TimedList | PermitZoneList): NonNullable<PlateFlag['where']> => {
    const zone = l.type === 'timed' ? kerbPermitZone(l) : l;
    return { ...(zone.councilCode ? { council: zone.councilCode } : {}), ...(zone.rpa ? { rpa: zone.rpa } : {}), street: l.segment.street };
  };

  /** Owner 29/12/2026: a plate seen with a visitor permit is tagged, so its next alert in this area asks for one. */
  const tagVisitor = async (scan: ScanRecord, l: PlateList, permit?: FlagPermit): Promise<PlateFlag | undefined> => {
    if (l.type !== 'timed' && l.type !== 'permit_zone') return;
    const existing = await getFlag(scan.key);
    const flag = visitorTag({ plate: scan.plate, scanId: scan.id, capturedAt: scan.meta.capturedAt, now: Date.now(), where: permitTagWhere(l), ...(existing ? { existing } : {}), ...(permit ? { permit } : {}) });
    if (flag) await putFlag(flag);
    return flag ?? undefined;
  };

  /**
   * Owner 15/12/2026: an offence alert (701, 702 or 728) dismissed because the driver returned to the
   * vehicle (DRTV), or with an official warning instead of an infringement. No infringement; a timing
   * closes as dismissed (not re-alerted this period). A warning is kept on the scan (the vehicle's
   * record history, synced with the scan) and listed for the plate, so later scans show it.
   */
  const dismissOffence = (reason: DismissReason) =>
    saveDecision(async (r) => {
      const d = r.decision;
      if (!r.saved || r.dismissedReason) return r;
      const offer = currentOffer(r);
      if (!offer) return r;
      const officer = officerNumber(settings().officerNumber);
      const blocked = reason === 'warning' ? warningBlocked(officer, offer) : null;
      if (blocked) { app.toast(blocked, 'error'); return r; }
      dismissOpen = false;
      const now = Date.now();
      const offence = { code: offer.code, timeFrom: offer.timeFrom, officerNumber: officer };
      const obs = d.kind === 'permit_unconfirmed' ? undefined : r.comparison?.observation ?? (d.kind === 'timed_resighting' ? d.observation : d.kind === 'timed_new' ? r.observation : undefined);
      let next: ResultState;
      if (obs && list?.type === 'timed') {
        const out = applyDismissal({ scan: r.saved, observation: obs, reason, at: now, offence });
        await dismissOverstay(out);
        next = { ...r, saved: out.scan, comparison: r.comparison ? { ...r.comparison, observation: out.observation, current: out.scan } : null,
          observation: d.kind === 'timed_new' ? out.observation : r.observation, dismissedReason: reason };
      } else {
        const saved = offenceDismissedScan(r.saved, reason, now, offence);
        await saveScan(saved);
        next = { ...r, saved, dismissedReason: reason };
      }
      const saved = next.saved!;
      if (saved.warning) {
        const entry: PlateWarning = { ...saved.warning, scanId: saved.id, plate: saved.plate, listId: saved.listId };
        await putKvsAndQueue([[`${WARNING_KV}${plateKey(saved.plate)}:${saved.id}`, entry]]);
      }
      void logDiag(reason === 'warning' ? 'warning_recorded' : 'drtv', { plate: saved.plate, code: offer.code, scanId: saved.id, listId: saved.listId });
      return next;
    });

  /**
   * Dismiss with a reason (owner direction 30/11/2026): an overstay, a no-payment result, or a first
   * sighting not timed yet. The scan keeps the reason; disability, permit and emergency tag the plate.
   */
  const dismissAlert = (reason: DismissReason) =>
    decide(async (r, l, at) => {
      const d = r.decision;
      if (!r.saved || r.dismissedReason) return r;
      dismissOpen = false;
      if (d.kind === 'red_sign') {
        const saved: ScanRecord = { ...((await getScan(r.saved.id)) ?? r.saved), alertDismissal: { reason, at: Date.now() } };
        await saveScan(saved);
        return { ...r, saved, dismissedReason: reason };
      }
      if (d.kind === 'timed_proceed') {
        const r0 = d.then.instance.restriction;
        // Ticket or disability permit: the timing starts (disability: twice the allowance).
        if (reason === 'ticket_displayed') {
          const next = await continueTiming(r, l, at, d.then, { alertDismissal: { reason, at: Date.now() } });
          // Held for "Seen elsewhere": the ticket waives payment on the timing Confirm starts, as
          // applyDismissal does for a running timing.
          return { ...next, dismissedReason: reason, ...(next.decision.kind === 'timed_proceed' ? { heldWaiver: 'ticket' as const } : {}) };
        }
        if (reason === 'disability_permit') {
          if (!disabilityDoubles(r0.code, r0.description)) return r;
          const next = await continueTiming(r, l, at, { ...d.then, concession: 'disability' }, { alertDismissal: { reason, at: Date.now() } });
          await putFlag({ key: plateKey(r.plate), plate: r.plate, kind: 'disability', createdAt: Date.now(), sourceScanId: r.saved.id, confirmedDay: localDateString(at) });
          return { ...next, dismissedReason: reason };
        }
        // Permit displayed / police or emergency vehicle: no timer; the plate is tagged.
        const kind = DISMISS_REASONS.find((x) => x.reason === reason)?.flag;
        const where = permitTagWhere(l);
        const saved: ScanRecord = { ...r.saved, outcome: 'permit_valid', alertDismissal: { reason, at: Date.now() } };
        await saveScan(saved);
        if (kind) await putFlag({ key: plateKey(r.plate), plate: r.plate, kind, createdAt: Date.now(), sourceScanId: saved.id, confirmedDay: localDateString(at), ...(kind === 'permit' ? { where } : {}) });
        return { ...r, saved, dismissedReason: reason };
      }
      const obs = r.comparison?.observation ?? (d.kind === 'timed_resighting' ? d.observation : d.kind === 'timed_new' ? r.observation : undefined);
      if (!obs) return r;
      if (reason === 'disability_permit' && disabilityBlocked(obs, r.saved.meta.capturedAt, l.restrictions.find((x) => x.id === obs.restrictionId)?.description)) return r;
      const out = applyDismissal({ scan: r.saved, observation: obs, reason, at: Date.now(), where: permitTagWhere(l) });
      await dismissOverstay(out);
      // Disability: the same sighting re-timed against twice the allowance (no longer an overstay).
      const decision: Decision = d.kind === 'timed_new'
        ? (reason === 'disability_permit' ? { ...d, concession: 'disability' } : d)
        : reason === 'disability_permit' ? resighting(out.observation, r.saved.meta.capturedAt) : d;
      const comparison = r.comparison
        ? { ...r.comparison, observation: out.observation, current: out.scan, ...(reason === 'disability_permit' ? { remainingMs: decision.kind === 'timed_resighting' ? decision.remainingMs : 0, overstay: false } : {}) }
        : null;
      return { ...r, decision, saved: out.scan, comparison, observation: d.kind === 'timed_new' ? out.observation : r.observation, dismissedReason: reason };
    });

  /**
   * "Possible earlier sighting" (WF-S28 28b/28c): the officer links the scan to one running timing
   * ("Same vehicle") or records a new one ("Different vehicle"). Every candidate shown is logged
   * with the choice; the scan keeps the plate as read and the timing records the linked scan.
   */
  const resolvePossible = async (obs: Observation | null) => {
    if (!result || !list || list.type !== 'timed' || result.decision.kind !== 'timed_possible' || !pending) return;
    const d = result.decision;
    const l = list;
    phase = 'saving';
    app.update();
    try {
      const at = pending.meta.capturedAt;
      const now = Date.now();
      for (const o of d.candidates) lookalikes.push(logChoice(result.plate, { source: 'timed', observation: o }, obs?.id === o.id ? 'same' : 'different', now));
      if (obs) {
        plateInput = obs.plate;
        logPlateCorrection(obs.plate);
        phase = 'confirm';
        await check();
        // A prompt opened by Check (too early, 8 Dec 1.2) waits on the confirm screen.
        if ((phase as Phase) === 'confirm') { app.update(); return; }
      } else if (elsewhereOpen && !isNoParking(d)) {
        // 1.2: the timing here waits for the officer to confirm "Seen elsewhere".
        const then: Extract<Decision, { kind: 'timed_new' }> = { kind: 'timed_new', instance: d.instance, ...(d.concession ? { concession: d.concession } : {}) };
        const saved = await makeRecord(result.plate, l.id, 'reviewed', null, { timingHeld: true });
        await saveScan(saved);
        result = { ...result, decision: { kind: 'timed_proceed', then }, saved };
        feedback('warn', settings());
      } else {
        const saved = await recordNew(result.plate, l, at, d.instance, {}, d.concession);
        const observation = saved.observationId ? await getObservation(saved.observationId) : undefined;
        result = { ...result, decision: { kind: 'timed_new', instance: d.instance, concession: d.concession }, saved, observation };
        feedback('ok', settings());
      }
      // Same post-record processing as check() and saveDecision(): seen elsewhere (27h), payment lookup.
      result = await elsewhereOf(result);
      void autoLookup();
      phase = 'result';
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
      phase = 'result';
    }
    app.update();
  };

  /** Hot-list look-alike (28e): this is the hot-list vehicle — recorded as a hot-list sighting. */
  const confirmHotLookalike = (x: HotLookalike) => {
    if (!pending) return;
    hotConfirmed.add(x.entry.id);
    lookalikes.push(logChoice(normalisePlate(plateInput), x, 'hot_confirmed'));
    lookalikePrompt = null;
    void check();
  };

  /** Hot-list look-alike (28e): not the hot-list vehicle — logged on the entry log, check continues as read. */
  const declineHotLookalike = async (x: HotLookalike) => {
    if (!pending) return;
    const readAs = normalisePlate(plateInput);
    hotDeclined.add(x.entry.id);
    lookalikes.push(logChoice(readAs, x, 'not_hot'));
    const at = Date.now();
    await putHotEvent({
      id: uid(), kind: 'lookalike_not_matched', plate: x.entry.plate, key: x.entry.key, hotListId: x.list.id, hotListEntryId: x.entry.id,
      scanId: null, at, atLocal: toLocalIso(at), officerNumber: settings().officerNumber, location: fixOf(pending.meta.location), device: navigator.userAgent, readAs,
    }).catch(() => undefined);
    lookalikePrompt = lookalikePrompt?.kind === 'hot' && lookalikePrompt.items.length > 1 ? { kind: 'hot', items: lookalikePrompt.items.filter((y) => y !== x) } : null;
    if (!lookalikePrompt) void check();
    else app.update();
  };

  /** Permit look-alike (28f): the displayed permit shows the permit plate — re-check as that plate. */
  const confirmPermitPlate = (x: PermitLookalike) => {
    lookalikes.push(logChoice(normalisePlate(plateInput), x, 'permit_plate'));
    permitDecided = true;
    lookalikePrompt = null;
    plateInput = x.entry.plate;
    logPlateCorrection(plateInput);
    void check();
  };

  /** Permit look-alike (28f): not a match — check as read. */
  const declinePermitLookalike = () => {
    if (lookalikePrompt?.kind !== 'permit') return;
    const readAs = normalisePlate(plateInput);
    for (const x of lookalikePrompt.items) lookalikes.push(logChoice(readAs, x, 'not_permit'));
    permitDecided = true;
    lookalikePrompt = null;
    void check();
  };

  /** Too early (8 Dec 1.2) → Wait: discard this read; nothing is recorded. */
  const tooEarlyWait = () => {
    if (!tooEarlyPrompt) return;
    void logDiag('too_early', tooEarlyEvent(tooEarlyPrompt.plate, tooEarlyPrompt.remainingMs, 'wait'));
    app.toast(`${tooEarlyPrompt.plate} not recorded · rescan after allowance.`, 'info');
    resetToLive();
    app.update();
  };

  /** Too early (8 Dec 1.2) → Record anyway: within allowance, as before. */
  const tooEarlyRecordAnyway = () => {
    if (!tooEarlyPrompt) return;
    void logDiag('too_early', tooEarlyEvent(tooEarlyPrompt.plate, tooEarlyPrompt.remainingMs, 'record'));
    tooEarlyPrompt = null;
    tooEarlyRecord = true;
    void check();
  };

  const tooEarlySheet = (x: { plate: string; remainingMs: number }): TemplateResult => html`<section class="card mt-4 border-2 border-alert" role="alertdialog" aria-labelledby="too-early-title" data-testid="too-early">
    <div class="flex items-start gap-3">
      <span class="text-alert-strong">${icon('clock', 'h-7 w-7')}</span>
      <div class="min-w-0 flex-1">
        <h2 id="too-early-title" class="text-lg font-bold text-neutral-900">${tooEarlyTitle(x.remainingMs)}</h2>
        <p class="mt-1 text-sm text-neutral-700"><span class="font-plate font-bold">${x.plate}</span> is still within its allowance. Wait discards this read; Record anyway records it within allowance.</p>
      </div>
    </div>
    <div class="mt-3 grid grid-cols-2 gap-3">
      <button type="button" class="btn-primary min-h-12" data-testid="too-early-wait" @click=${tooEarlyWait}>Wait</button>
      <button type="button" class="btn-secondary min-h-12" data-testid="too-early-record" @click=${tooEarlyRecordAnyway}>Record anyway</button>
    </div>
  </section>`;

  /** The officer says which side of a section's end the vehicle is on; the check runs again with it. */
  const answerSection = (id: string, inside: boolean) => {
    const l = captureList ?? list;
    if (!pending || !l || phase === 'saving') return;
    sectionAnswers = { ...sectionAnswers, [id]: inside };
    sectionPrompt = null;
    // "Not in the bus zone" on the result: the same capture is checked again and its record replaced.
    result = null;
    evidence = null;
    pending = { ...pending, meta: { ...pending.meta, ...captureContext(l, pending.meta.capturedAt, { fix: pending.meta.location, answers: sectionAnswers }) } };
    void logDiag('section_answer', { listId: l.id, inside, accuracy: pending.meta.location?.accuracy ?? null });
    phase = 'confirm';
    app.update();
    void check();
  };

  const metres = (m: number) => `${Math.round(m)} m`;
  const kerbLine = () => { const l = captureList ?? list; return l?.type === 'timed' ? segmentPoints(l.segment) : null; };

  const sectionAskSheet = (a: SectionAsk): TemplateResult => {
    const name = sectionPlaceName(a.sign);
    return decisionSheet({
      testid: 'section-ask',
      pill: statusPill('verify', 'Near an end'),
      title: `In the ${name}?`,
      body: html`<div>${plateBadge(normalisePlate(plateInput), 'lg')}</div>
        <p class="mt-3">${a.toEnd === null ? 'No GPS position good enough to tell.' : `You are ${metres(a.toEnd)} from its end. GPS is ±${metres(a.accuracy!)} and the end is ±${metres(a.endAccuracy!)}.`}</p>`,
      actions: html`<button type="button" class="btn-primary w-full" data-testid="section-inside" @click=${() => answerSection(a.id, true)}>Yes, in the ${name}</button>
        <button type="button" class="btn-secondary w-full" data-testid="section-outside" @click=${() => answerSection(a.id, false)}>No, outside it${a.outside ? ` (${a.outside})` : ''}</button>
        <p class="text-center text-sm text-neutral-600">Nothing starts until you answer.</p>`,
    });
  };

  /** Vehicle has moved since the first sighting: close the old chalk and restart from this scan. */
  const resetObservation = async () => {
    if (!result?.comparison || !list || list.type !== 'timed') return;
    const { observation, current } = result.comparison;
    const ok = await app.confirm({
      title: 'Vehicle moved?',
      body: `Close the current timing for ${observation.plate} and start a new allowance from this scan (${formatClock(current.meta.capturedAt)}).`,
      confirmLabel: 'Restart timing',
    });
    if (!ok) return;
    const at = current.meta.capturedAt;
    await putObservation({ ...observation, status: 'reset', closedAt: at });
    const view = kerbView(list, at, { fix: current.meta.location, answers: sectionAnswers });
    let instance = view.ask ? null : restrictionInForce(view.list, at);
    // A Clearway or No Stopping sign is not timed. A No Parking timer keeps its own times.
    if (instance?.restriction.redSign && instance.restriction.redSign !== 'no_parking') instance = null;
    else if (instance?.restriction.redSign && observation.redSign)
      instance = { ...instance, restriction: { ...instance.restriction, limitMinutes: observation.limitMinutes, graceMinutes: observation.graceMinutes } };
    if (!instance) {
      app.toast('Timing closed · no restriction in force.', 'warn');
      resetToLive();
      return;
    }
    const obsId = uid();
    const updatedScan: ScanRecord = { ...current, observationId: obsId, outcome: 'recorded' };
    const obs = newObservation({ id: obsId, list, plate: current.plate, scanId: current.id, at, instance });
    await saveScan(updatedScan, obs);
    app.toast(`New ${instance.restriction.code} allowance started for ${current.plate}.`, 'success');
    resetToLive();
  };

  /* ────────────────────────────── Render ────────────────────────────── */

  /** State of registration at review: read on the plate, assumed from the area (to check), or set by the officer. */
  const stateField = (): TemplateResult => {
    const st = reviewState();
    const hint = st.stateSource === 'officer' ? 'Set by you' : st.stateSource === 'ocr' ? 'Read on the plate' : st.state ? 'Assumed from the patrol area: check the plate (interstate vehicles)' : 'Not read: choose the state on the plate';
    return html`<label class="mt-4 block">
      <span class="field-label">State of registration</span>
      <select class="field ${st.stateSource === 'inferred' ? 'border-alert' : ''}" data-testid="review-state" .value=${st.state}
        @change=${(e: Event) => {
          stateChoice = (e.target as HTMLSelectElement).value || null;
          void logDiag('state_set', { plate: normalisePlate(plateInput), from: st.state, fromSource: st.stateSource ?? null, to: stateChoice });
          app.update();
        }}>
        ${st.state ? nothing : html`<option value="" selected>—</option>`}
        ${PLATE_STATE_CODES.map((c) => html`<option value=${c} ?selected=${c === st.state}>${c}</option>`)}
      </select>
      <span class="text-sm ${st.stateSource === 'inferred' || !st.state ? 'text-alert-strong' : 'text-neutral-600'}" data-testid="review-state-source">${hint}</span>
    </label>`;
  };

  /** The make read for a patrol capture, with where it came from; nothing when there is none. */
  const makeNote = (): TemplateResult | typeof nothing => {
    if (!fromPatrol) return nothing;
    if (logoRead && !logoRead.read) return html`<p class="mt-3 text-sm text-neutral-600" data-testid="review-make">Reading make…</p>`;
    const read: { make: string; source?: MakeSource } = logoRead?.read ?? { make: ocr?.make ?? '' };
    const make = makeForPlate(read.make, ocr?.plate ?? '', normalisePlate(plateInput));
    if (!make) return nothing;
    const from = makeSourceLabel({ vehicleRead: { make, ...(read.source ? { makeSource: read.source } : {}) } });
    return html`<p class="mt-3 text-sm text-neutral-600" data-testid="review-make">Make <span class="font-semibold text-neutral-900">${make}</span> · ${from}</p>`;
  };

  /** GPS accuracy: colour + icon + text. Poor or missing GPS is amber (act: move to open sky), never red. */
  const geoBadge = (onCamera = true): TemplateResult => {
    const warn = settings().accuracyWarnMetres;
    const base = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm font-semibold whitespace-nowrap';
    if (geoState.status === 'fix') {
      const acc = `±${Math.round(geoState.fix.accuracy)} m`;
      const tone = accuracyTone(geoState.fix.accuracy, warn);
      if (tone === 'good') return html`<span class="${base} ${TONE_PILL.active}" data-gps="good">${icon('pin', 'h-4 w-4')} ${acc}</span>`;
      if (tone === 'fair') return html`<span class="${base} ${onCamera ? 'border-white/40 bg-black/50 text-white' : TONE_PILL.inactive}" data-gps="fair">${icon('pin', 'h-4 w-4')} ${acc}</span>`;
      return html`<span class="${base} ${TONE_PILL.alert}" data-gps="poor">${icon('alert', 'h-4 w-4')} Poor GPS ${acc}</span>`;
    }
    const label =
      geoState.status === 'denied'
        ? 'GPS denied'
        : geoState.status === 'unsupported'
          ? 'No GPS'
          : geoState.status === 'error'
            ? 'GPS error'
            : 'GPS…';
    const searching = geoState.status === 'idle' || geoState.status === 'searching';
    return html`<span class="${base} ${searching ? (onCamera ? 'border-white/40 bg-black/50 text-white' : TONE_PILL.inactive) : TONE_PILL.alert}">${icon(searching ? 'pin' : 'alert', 'h-4 w-4')} ${label}</span>`;
  };

  /** The red sign in force on this kerb now, for the camera and the patrol camera. */
  const redSignNow = (now = Date.now()) => {
    const i = list?.type === 'timed' ? restrictionInForce(list, now) : null;
    return i?.restriction.redSign ? { name: signName(i.restriction).toUpperCase(), until: signUntil(i, now).replace(/^In force /, '') } : null;
  };
  const redSignStrip = (): TemplateResult | typeof nothing => {
    const s = redSignNow();
    return s ? html`<p class="mt-2 flex items-center justify-between gap-3 rounded-sm bg-sign-red px-3 py-1.5 font-bold text-white" data-testid="camera-red-sign"><span>${s.name}</span><span>${s.until}</span></p>` : nothing;
  };
  /** The same strip on the patrol camera, sent when it changes. */
  let patrolSign: string | null = null;
  const showPatrolSign = async () => {
    if (!nativeActive) { patrolSign = null; return; }
    const s = redSignNow();
    const text = s ? `${s.name} · ${s.until}` : '';
    if (text === (patrolSign ?? '')) return;
    patrolSign = text;
    // Refused until the camera screen is up: sent again on the next tick.
    await patrol.setSign({ text }).catch(() => { patrolSign = null; });
  };

  /* Camera chrome stays dark: it sits over the live image (functional, not brand — assessment D1). */
  // SOS shares its row only with Back and the list name, which gives way; the status row (GPS,
  // diagnostics, clock) is below, so its text can never push SOS off the screen (owner 25/12/2026).
  const topBar = (): TemplateResult => {
    // The part a list covers can be all that tells two lists apart: it wraps, and the cross streets give way first.
    const segmentName = list?.type === 'timed' || list?.type === 'permit_zone' ? scanTitle(list) : null;
    return html`<div class="absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/80 to-transparent px-3 pt-[calc(var(--safe-top)+0.5rem)] pb-6" data-testid="camera-bar">
    <div class="flex items-center gap-2">
      <button type="button" class="btn min-h-11 flex-none px-2 text-white hover:bg-white/10" aria-label="Back" data-back="page" @click=${() => (phase === 'processing' ? void leaveCapture() : leave())}>${icon('back', 'h-6 w-6')}</button>
      <div class="min-w-0 flex-1" data-testid="camera-title">
        ${segmentName ? html`<p class="flex items-baseline gap-1.5 text-white" data-testid="camera-segment"><span class="min-w-0 truncate font-bold">${segmentName.street}</span>${segmentName.between ? html`<span class="min-w-0 flex-1 truncate text-xs font-normal text-white/80" data-testid="camera-between">${segmentName.between}</span>` : nothing}${segmentName.part ? html`<span class="max-w-[60%] flex-none text-xs font-normal text-white/80" data-testid="camera-part">${segmentName.part}</span>` : nothing}</p>` : html`<p class="truncate font-bold text-white">${list?.name ?? ''}</p>`}
        ${list?.type === 'timed' || list?.type === 'permit_zone'
          ? html`<p class="flex flex-wrap gap-x-2 font-plate text-sm font-semibold text-white" data-testid="camera-kerb">${scanLine(list, Date.now(), geo.bestRecent(), settings().accuracyWarnMetres).map((part) => html`<span class="whitespace-nowrap">${part}</span> `)}</p>`
          : html`<p class="truncate text-xs text-white/80">${noList ? 'Check only · no timer' : list?.type === 'hot' ? 'Hot list scan' : 'Allow list check'}</p>`}
      </div>
      <!-- WS3 1.1 (OQ26-4): always reachable. Without a dispatch connection Code 1 tells the officer to use the radio. -->
      <button type="button" class="btn min-h-11 min-w-14 flex-none bg-emergency px-2 font-bold text-white" aria-label="Raise Code 1" data-testid="camera-sos" @click=${() => void raiseCode1({ cause: 'duress' })}>SOS</button>
    </div>
    ${redSignStrip()}
    <div class="mt-2 flex flex-wrap items-center gap-2" data-testid="camera-status">
      ${geoBadge()}
      ${settings().diagnostics
        ? html`<span class="inline-flex items-center gap-1 rounded-full border border-white/40 bg-black/50 px-2 py-0.5 text-xs font-semibold tracking-[0.04em] text-white" data-testid="diag-indicator" title="Field diagnostics recording">${icon('activity', 'h-3.5 w-3.5')} DIAG</span>`
        : nothing}
      <span class="ml-auto font-plate text-sm text-white tabular-nums">${formatClock(Date.now())}</span>
    </div>
  </div>`;
  };

  /* Zoom: tap a preset to jump to it; long-press any preset to open the slider. */
  const chooseZoom = async (z: number, persist: boolean) => {
    if (!caps.zoom) return;
    await camera.setZoom(clampZoom(z, caps.zoom));
    if (persist) await app.updateSettings({ cameraZoom: camera.zoom });
    else app.update();
  };

  const zoomControls = (): TemplateResult | typeof nothing => {
    if (!caps.zoom) return nothing;
    const range = sliderRange(caps.zoom);
    const startPress = () => {
      longPressed = false;
      clearTimeout(pressTimer);
      pressTimer = window.setTimeout(() => {
        longPressed = true;
        zoomSliderOpen = !zoomSliderOpen;
        app.update();
      }, LONG_PRESS_MS);
    };
    const endPress = () => clearTimeout(pressTimer);
    return html`<div class="mb-4" data-testid="zoom-controls">
      ${zoomSliderOpen
        ? html`<label class="mb-3 flex items-center gap-3 text-sm text-white">
            <span class="w-12 font-plate tabular-nums">${formatZoom(camera.zoom)}</span>
            <input type="range" class="flex-1 accent-accent" aria-label="Zoom" data-testid="zoom-slider"
              min=${range.min} max=${range.max} step=${range.step} .value=${String(camera.zoom)}
              @input=${(e: Event) => void chooseZoom(Number((e.target as HTMLInputElement).value), false)}
              @change=${(e: Event) => void chooseZoom(Number((e.target as HTMLInputElement).value), true)} />
          </label>`
        : nothing}
      <div class="flex justify-center">
        <button type="button" data-testid="zoom-button"
          class="min-h-12 min-w-20 rounded-full border border-white/50 bg-black/50 px-4 font-plate text-base font-semibold tabular-nums text-white"
          aria-label=${`Zoom ${formatZoom(camera.zoom)}. Tap for the next zoom step, long-press for a custom zoom.`}
          @pointerdown=${startPress} @pointerup=${endPress} @pointerleave=${endPress} @pointercancel=${endPress}
          @contextmenu=${(e: Event) => e.preventDefault()}
          @click=${() => {
            if (longPressed) { longPressed = false; return; }
            zoomSliderOpen = false;
            void chooseZoom(nextPreset(camera.zoom, range), true);
          }}>${formatZoom(camera.zoom)}</button>
      </div>
    </div>`;
  };

  const cameraButton = 'btn min-h-14 w-16 flex-col gap-0 px-0 text-xs text-white hover:bg-white/10';

  const liveControls = (): TemplateResult => html`<div class="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 to-transparent px-4 pt-10 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
    ${hasPatrol() ? html`<div class="mx-auto mb-4 grid max-w-md grid-cols-2 gap-3">
        <button type="button" class="btn-secondary w-full justify-center" aria-label="Start walking patrol" @click=${() => beginPatrol('walking')}>${icon('walking')} Walking</button>
        <button type="button" class="btn-secondary w-full justify-center" aria-label="Start vehicle patrol" @click=${() => beginPatrol('vehicle')}>${icon('vehicle')} Vehicle</button>
      </div>` : nothing}
    ${zoomControls()}
    <div class="flex items-center justify-between">
      <button type="button" class=${cameraButton} data-testid="manual-entry" @click=${() => void capture(true)} ?disabled=${phase !== 'live'}>
        ${icon('keyboard', 'h-6 w-6', 1.75)} Manual
      </button>
      <button type="button" aria-label="Capture number plate" data-testid="shutter"
        class="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white bg-white/20 transition active:scale-[0.96] disabled:opacity-40"
        ?disabled=${phase !== 'live'} @click=${() => void capture(false)}>
        ${phase === 'processing' ? spinner('h-8 w-8 text-white') : html`<span class="h-14 w-14 rounded-full bg-white"></span>`}
      </button>
      ${caps.torch
        ? html`<button type="button" class="${cameraButton} ${camera.torchOn ? 'text-accent' : ''}" aria-pressed=${camera.torchOn}
            @click=${toggleTorch}>${icon('torch', 'h-6 w-6', 1.75)} ${camera.torchOn ? 'Torch on' : 'Torch'}</button>`
        : html`<button type="button" class=${cameraButton} @click=${() => fileRef.value?.click()}>
            ${icon('upload', 'h-6 w-6', 1.75)} Photo
          </button>`}
    </div>
    ${phase === 'processing'
      ? html`<p class="mt-3 text-center text-sm text-white">${ocrStatus && ocrStatus.progress < 1 ? `${ocrStatus.status} ${Math.round(ocrStatus.progress * 100)}%` : 'Reading plate…'}</p>`
      : html`<p class="mt-3 text-center text-sm text-white/80">Fit the number plate inside the frame</p>`}
  </div>`;

  const cameraLayer = (): TemplateResult => html`<div class="fixed inset-0 z-10 bg-black ${phase === 'live' || phase === 'processing' || phase === 'starting' ? '' : 'invisible'}" data-no-swipe>
    <video ${ref(videoRef)} class="h-full w-full object-cover" autoplay muted playsinline></video>
    <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div ${ref(guideRef)} class="scan-guide relative aspect-[3/1] w-[82%] max-w-xl rounded-md border-4 border-accent">
        <span class="absolute -top-7 left-0 text-xs font-semibold text-white">Plate</span>
      </div>
    </div>
    ${phase === 'starting' ? html`<div class="absolute inset-0 flex items-center justify-center text-white">${spinner('h-10 w-10')}</div>` : nothing}
    ${topBar()}
    ${liveControls()}
  </div>`;

  const metaSummary = (p: PendingCapture): TemplateResult => {
    const loc = p.meta.location;
    const warn = settings().accuracyWarnMetres;
    // Package 8: a fix older than the review bound (5 s) is flagged stale.
    const stale = Math.abs(p.meta.locationAgeMs ?? 0) > FIX_BOUNDS.review[1];
    return html`<dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt class="text-neutral-600">${p.meta.timeSource === 'file_selection' ? 'Photo selected' : p.meta.timeSource === 'typed' ? 'Entry started' : 'Capture time'}</dt>
      <dd class="font-plate text-neutral-900" title=${p.meta.capturedAtLocal}>${formatStamp(p.meta.capturedAt)}</dd>
      <dt class="text-neutral-600">Zone</dt>
      <dd class="text-neutral-900">${p.meta.timeZone}</dd>
      <dt class="text-neutral-600">Location</dt>
      <dd>
        ${loc
          ? html`<span class="font-plate text-neutral-900">${formatLatLng(loc)}</span>
              ${(loc.accuracy > warn || stale)
                ? html`<span class="ml-1 inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} ±${Math.round(loc.accuracy)} m · ${stale ? `fix ${Math.round(p.meta.locationAgeMs! / 1000)} s old` : 'low accuracy'}</span>`
                : html`<span class="ml-1 inline-flex items-center gap-1 text-active-strong">${icon('check', 'h-4 w-4')} ±${Math.round(loc.accuracy)} m</span>`}`
          : html`<span class="inline-flex items-center gap-1 font-semibold text-alert-strong">${icon('alert', 'h-4 w-4')} Unavailable — no GPS fix</span>`}
      </dd>
    </dl>`;
  };

  /** Load the plates held, once per capture, for the look-alike hint (28a). */
  const loadHintSources = async () => {
    if (hintSources || hintLoading || !list) return;
    hintLoading = true;
    try {
      const [hotLists, allowLists, observations] = await Promise.all([getHotLists(), getAllowLists(), list.type === 'timed' ? getActiveObservations(list.id) : Promise.resolve([] as Observation[])]);
      hintSources = { hotLists, allowLists, observations };
    } finally {
      hintLoading = false;
      app.update();
    }
  };

  /**
   * 28a: amber strip while the plate field is a look-alike of a plate held. Does not block Check.
   * A hot-list candidate is named only as "a hot-list plate" until Check (OQ28-8).
   */
  const lookalikeHint = (): TemplateResult | typeof nothing => {
    if (!hintSources) {
      void loadHintSources();
      return nothing;
    }
    const plate = normalisePlate(plateInput);
    const x = firstLookalike(plate, { ...hintSources, list: list?.type === 'timed' || list?.type === 'permit_zone' ? list : null });
    if (!x) return nothing;
    const text =
      x.source === 'hot'
        ? html`Look-alike of a hot-list plate — Check will ask you to verify`
        : x.source === 'allow'
          ? html`Look-alike of permit plate <span class="font-plate">${x.entry.plate}</span> · ${x.list.name}`
          : html`Look-alike of <span class="font-plate">${x.observation.plate}</span> — timed on this segment · since <span class="font-plate">${formatClock(x.observation.startedAt)}</span>`;
    return html`<div class="mt-4 flex items-start gap-2 rounded-md border-2 border-alert bg-alert-bg p-3 text-sm text-neutral-900" role="status" data-testid="lookalike-hint">
      <span class="text-alert-strong">${icon('question', 'h-5 w-5')}</span><p>${text}</p>
    </div>`;
  };

  /** 28e: hot-list look-alike in verify form. The officer must choose; it is never dropped. */
  const hotLookalikeSheet = (items: HotLookalike[]) => {
    const read = normalisePlate(plateInput);
    return html`<div class="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="alertdialog" aria-modal="true" aria-labelledby="hot-verify-title" data-testid="hot-lookalike">
      <section class="max-h-[92vh] w-full max-w-md overflow-auto rounded-t-xl border-4 border-alert bg-surface pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-xl sm:rounded-xl sm:pb-4">
        <div class="flex items-center gap-3 bg-alert px-4 py-3 text-alert-text">
          ${icon('question', 'h-8 w-8', 1.75)}
          <div><p class="text-xs font-bold tracking-[0.08em] uppercase">Officer safety · verify plate</p><p id="hot-verify-title" class="text-lg font-bold">Possible hot list match</p></div>
        </div>
        <div class="p-4">
          <p class="text-sm text-neutral-800">Check plate from a safe position.</p>
          ${items.map(
            (x) => html`<div class="mt-3 rounded-md border border-alert-border bg-alert-bg p-3" data-testid="hot-lookalike-item">
              <div class="grid grid-cols-2 gap-3">
                <div><p class="text-xs font-semibold text-neutral-700">This scan</p>
                  ${cropUrl || frameUrl ? viewable(html`<img src=${cropUrl || frameUrl} alt="This scan" class="mt-1 aspect-[3/1] w-full rounded-md bg-black object-contain" />`, () => void openFullFrame('Whole frame of this scan')) : nothing}
                  <div class="mt-1">${plateBadge(read, 'md')}</div></div>
                <div><p class="text-xs font-semibold text-neutral-700">Hot list</p>
                  <p class="mt-1 flex aspect-[3/1] items-center justify-center rounded-md border border-dashed border-neutral-300 text-xs text-neutral-600">No image held</p>
                  <div class="mt-1">${plateBadge(x.entry.plate, 'md')}</div></div>
              </div>
              <div class="mt-2 flex flex-wrap items-center gap-2">${riskPill(x.entry.riskLevel, RISK_LEVEL_LABELS[x.entry.riskLevel])}
                <span class="text-sm font-semibold text-neutral-900">${describeVehicle(x.entry) || 'No vehicle details'}</span></div>
              <div class="mt-3 grid gap-2">
                <button type="button" class="btn-primary" data-testid="hot-lookalike-same" @click=${() => confirmHotLookalike(x)}>${icon('shield')} Same vehicle — hot list sighting</button>
                <button type="button" class="btn-secondary" data-testid="hot-lookalike-not" @click=${() => void declineHotLookalike(x)}>Not the hot-list vehicle</button>
              </div>
            </div>`,
          )}
        </div>
      </section>
    </div>`;
  };

  /** 28f: a similar permit plate never exempts; the officer checks the vehicle's displayed permit. */
  const permitLookalikeSheet = (items: PermitLookalike[]) =>
    decisionSheet({
      testid: 'permit-lookalike',
      pill: statusPill('verify', 'Similar permit plate'),
      title: 'Check the vehicle’s displayed permit',
      body: html`<p>Similar to a permit plate. Check the plate.</p>
        <ul class="mt-3 grid gap-3">
          ${items.map(
            (x) => html`<li class="rounded-md border border-neutral-200 bg-surface-sunken p-3" data-testid="permit-lookalike-item">
              <div class="grid grid-cols-2 gap-3">
                <div><p class="text-xs font-semibold text-neutral-700">This capture</p><div class="mt-1">${plateBadge(normalisePlate(plateInput), 'md')}</div></div>
                <div><p class="text-xs font-semibold text-neutral-700">Permit held</p><div class="mt-1">${plateBadge(x.entry.plate, 'md')}</div></div>
              </div>
              <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                <dt class="text-neutral-600">List</dt><dd>${x.list.name}</dd>
                ${x.entry.permitNo ? html`<dt class="text-neutral-600">Permit</dt><dd class="font-plate">#${x.entry.permitNo}</dd>` : nothing}
                ${hasVehicle(x.entry) ? html`<dt class="text-neutral-600">Vehicle</dt><dd class="font-semibold">${describeVehicle(x.entry)}</dd>` : nothing}
                ${x.entry.validTo ? html`<dt class="text-neutral-600">Valid to</dt><dd>${formatIsoDate(x.entry.validTo)}</dd>` : nothing}
              </dl>
              <button type="button" class="btn-primary mt-3 w-full" data-testid="permit-lookalike-confirm" @click=${() => confirmPermitPlate(x)}>${icon('edit')} Permit plate confirmed — edit plate</button>
            </li>`,
          )}
        </ul>`,
      actions: html`<button type="button" class="btn-secondary" data-testid="permit-lookalike-not" @click=${declinePermitLookalike}>Not a match — check as read</button>`,
    });

  const confirmPanel = (): TemplateResult => {
    const p = pending!;
    const busy = phase === 'saving';
    const block = checkBlock();
    // A manual entry has no read to retake: back (or Dismiss) leaves it.
    const manualEntry = !fromPatrol && !!manualChain;
    return html`${header({
        title: manualEntry ? 'Manual entry' : 'Confirm plate',
        subtitle: (captureList ?? list)?.name,
        back: busy ? undefined : () => void leaveCapture(),
        actions: fromPatrol
          ? html`<span class="px-2 text-sm text-white/90" data-testid="review-remaining">${queue.length ? `${queue.length} more to review` : 'Last capture'}${autoAccepted ? ` · ${autoAccepted} accepted` : ''}</span>`
          : manualEntry ? html`<span class="px-2 text-sm text-white/90" data-testid="manual-count">Entry ${manualCount}</span>` : nothing,
      })}
      <div class="mx-auto max-w-xl px-4 pt-4 pb-28">
        ${fromPatrol && reviewing?.rt?.note ? html`<p class="mb-3 rounded-md border border-neutral-200 bg-surface px-3 py-2 text-sm font-semibold" data-testid="patrol-note">On patrol: ${reviewing.rt.note}</p>` : nothing}
      ${variantCrops.length && cropUrl
        ? html`<div class="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Readings and their frames" data-testid="variant-frames">
            ${[{plate: ocr?.candidates[0] ?? plateInput, url: cropUrl}, ...variantCrops].map((v, i) => html`<figure>
              ${viewable(html`<img src=${v.url} alt=${`Frame read as ${v.plate}`} class="w-full rounded-md border border-neutral-200 bg-black object-contain max-h-40" />`,
                () => (i === 0 ? void openFullFrame(`Whole frame read as ${v.plate}`) : viewer.open(v.url, `Frame read as ${v.plate}`)), i === 0 ? 'open-full-frame' : 'open-variant-frame')}
              <figcaption class="mt-1 text-center font-plate text-sm font-bold">${v.plate}</figcaption></figure>`)}
          </div>`
        : cropUrl || frameUrl
        ? viewable(html`<img src=${cropUrl || frameUrl} alt="Captured plate" class="w-full rounded-md border border-neutral-200 bg-black object-contain ${frameUrl ? 'max-h-64' : 'max-h-40'}" />`, () => void openFullFrame('Whole captured frame'))
        : nothing}
      ${suggestions.length
        ? nearMatchSheet({
            imageUrl: cropUrl || frameUrl,
            plate: plateInput,
            suggestions,
            onEdit: () => { suggestions = []; editing = true; app.update(); plateInputRef.value?.focus(); },
            onNotMatch: () => { suggestions = []; dismissed = normalisePlate(plateInput); void check(); },
          })
        : nothing}
      ${lookalikePrompt?.kind === 'hot' ? hotLookalikeSheet(lookalikePrompt.items) : nothing}
      ${lookalikePrompt?.kind === 'permit' ? permitLookalikeSheet(lookalikePrompt.items) : nothing}
      ${tooEarlyPrompt ? tooEarlySheet(tooEarlyPrompt) : nothing}
      ${sectionPrompt ? sectionAskSheet(sectionPrompt) : nothing}
      ${confirmError ? html`<div class="mt-4">${banner('alert', confirmError.title, confirmError.body, 'confirm-error')}</div>` : nothing}
      ${fromPatrol ? nothing : lookalikeHint()}
      <form class="card mt-4" @submit=${(e: Event) => { e.preventDefault(); void check(); }}>
        <label for="plate" class="field-label">Number plate (editable)</label>
        <input ${ref(plateInputRef)} id="plate" name="plate" data-testid="plate-input"
          class="field text-center font-plate text-3xl font-bold tracking-[0.3em] uppercase ${confirmError?.field === 'plate' ? 'field-invalid' : ''}"
          aria-invalid=${confirmError?.field === 'plate' ? 'true' : 'false'}
          .value=${plateInput} maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text"
          @change=${() => logPlateCorrection(normalisePlate(plateInput))}
          @input=${(e: Event) => {
            plateInput = (e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z0-9]/g, '');
            void refreshTypedMeta();
            if (confirmError?.field === 'plate') confirmError = null;
            app.update();
          }} />
        ${ocr
          ? html`<p class="mt-2 text-xs text-neutral-600">${ocr.durationMs ? 'OCR confidence ' + ocr.confidence + '% · ' + ocr.durationMs + ' ms' : 'Patrol reading'}${ocr.rawText ? html` · raw <span class="font-plate">“${ocr.rawText}”</span>` : nothing}</p>
              ${ocr.candidates.length > 1
                ? html`<div class="mt-2 flex flex-wrap gap-2" role="group" aria-label="Other readings">
                    ${ocr.candidates.map(
                      // Field test 15/12/2026: in the patrol review one tap picks the reading and checks it.
                      (c) => html`<button type="button" class="chip-button font-plate" data-testid="reading-chip" aria-pressed=${plateInput === c}
                        aria-label=${fromPatrol ? `Check ${c}` : c} ?disabled=${busy}
                        @click=${() => {
                          plateInput = c;
                          logPlateCorrection(c);
                          if (confirmError?.field === 'plate') confirmError = null;
                          if (fromPatrol && !block) void check();
                          else app.update();
                        }}>${fromPatrol ? html`${icon('check', 'h-3.5 w-3.5')} ` : nothing}${c}</button>`,
                    )}
                  </div>
                  ${fromPatrol ? html`<p class="mt-1 text-xs text-neutral-600">Tap the right reading to check it.</p>` : nothing}`
                : nothing}`
          : html`<p class="mt-2 text-xs text-neutral-600">${ocrError || 'Manual entry'}</p>`}
        ${stateField()}
        ${makeNote()}
        <div class="mt-4 border-t border-neutral-200 pt-3">${metaSummary(p)}</div>
        ${block && !confirmError ? html`<div class="mt-4">${banner('alert', block.title, block.body, 'check-blocked')}</div>` : nothing}
        <div class="mt-4 grid ${fromPatrol || manualEntry ? 'grid-cols-2' : 'grid-cols-3'} gap-3">
          ${fromPatrol || manualEntry ? nothing : html`<button type="button" class="btn-secondary" @click=${() => resetToLive()} ?disabled=${busy}>${icon('refresh')} Retake</button>`}
          <button type="button" class="btn-secondary" data-testid="dismiss" @click=${() => void dismiss()} ?disabled=${busy}>${icon('archive')} Dismiss</button>
          <button type="submit" class="btn-primary" data-testid="check" ?disabled=${busy || !!block}>${busy ? spinner() : icon('check')} ${editing ? 'Save and recheck' : 'Check'}</button>
        </div>
      </form>
    </div>`;
  };

  /**
   * Officer-safety interrupt (WF-S27 27g). Persistent, never a toast, no pulse. Drawn as an
   * interaction-required (amber) alert: red stays reserved for Code 1 pending OQ27-1.
   */
  const hotAlert = (hits: HotHit[]): TemplateResult => html`<section class="overflow-hidden rounded-md border-4 border-alert bg-surface shadow-xl" role="alert" data-testid="hot-alert">
    <div class="flex items-center gap-3 bg-alert px-4 py-3 text-alert-text">
      ${icon('shield', 'h-9 w-9', 1.75)}
      <div>
        <p class="text-xs font-bold tracking-[0.08em] uppercase">Officer safety</p>
        <p class="text-xl font-bold">Hot list match</p>
      </div>
    </div>
    <ul class="grid gap-3 p-4">
      ${hits.map(
        (h) => html`<li class="rounded-md border border-alert-border bg-alert-bg p-3">
          <div class="flex flex-wrap items-center gap-2">
            ${plateBadge(h.entry.plate, 'lg')}
            ${riskPill(h.entry.riskLevel, RISK_LEVEL_LABELS[h.entry.riskLevel])}
            ${h.strength === 'possible' ? statusPill('verify', 'Possible match — verify plate') : nothing}
          </div>
          <p class="mt-2 text-md font-bold text-neutral-900">${describeVehicle(h.entry) || 'No vehicle details'}</p>
          <div class="mt-2 flex flex-wrap gap-2">${h.entry.risks.map((r) => html`<span class="chip border-alert-border bg-surface text-sm text-alert-strong">${RISK_TAG_LABELS[r]}</span>`)}</div>
          ${h.entry.notes ? html`<p class="mt-2 text-sm whitespace-pre-line text-neutral-800">${h.entry.notes}</p>` : nothing}
          <p class="mt-2 text-xs text-neutral-700">List: ${h.list.name}</p>
        </li>`,
      )}
    </ul>
  </section>`;

  const evidenceTile = (label: string, s: ScanRecord): TemplateResult => html`<figure class="min-w-0">
    <figcaption class="mb-1 text-xs font-semibold text-neutral-700">${label}</figcaption>
    <a href="#/record/${s.id}"><img src=${urls.get(s.image)} alt="${label} evidence" class="aspect-[4/3] w-full rounded-md border border-neutral-200 bg-black object-cover" /></a>
    <p class="mt-1 font-plate text-sm text-neutral-900">${formatClock(s.meta.capturedAt)}</p>
    <p class="text-xs text-neutral-600">${s.meta.location ? `±${Math.round(s.meta.location.accuracy)} m` : 'no GPS'}</p>
  </figure>`;

  /**
   * WF-S29: Acknowledge (29a), Acknowledged (29b) and Queued (29c). Acknowledging is required before
   * Next scan; it raises a soft Code 1 with dispatch and the compliance coordinator, who expect a
   * radio response from the officer.
   */
  const hotAckPanel = (r: ResultState): TemplateResult => {
    const acks = r.hotAcks;
    const entryIds = [...new Set(r.hotHits.filter((h) => h.strength === 'exact').map((h) => h.entry.id))];
    const logLinks = html`<div class="mt-3 flex flex-wrap gap-x-4 gap-y-1">${entryIds.map(
      (id) => html`<a class="link text-sm" data-testid="hot-log-link" href="#/hotlog/${encodeURIComponent(id)}">View entry log${entryIds.length > 1 ? ` · ${r.hotHits.find((h) => h.entry.id === id)?.entry.plate}` : ''}</a>`,
    )}</div>`;
    if (!acks?.length)
      return html`<section class="card border-2 border-alert" data-testid="hot-ack-waiting"><p class="text-sm text-neutral-800">Answer the officer-safety alert: <strong>CODE 1</strong>, <strong>${CONFIRMED_LABEL}</strong> or <strong>${HOT_DISMISS_LABEL}</strong>.</p></section>`;
    const a = acks[0]!;
    const where = a.location ? html`<span class="font-plate">${a.location.lat.toFixed(5)}, ${a.location.lng.toFixed(5)} ±${Math.round(a.location.accuracyM)} m</span>` : 'no GPS fix';
    const code1 = a.response === 'code1';
    return html`<section class="rounded-md border-2 ${code1 ? 'border-emergency bg-emergency-bg' : 'border-active bg-active-bg'} p-4" data-testid="hot-acked" data-response=${a.response ?? ''}>
      ${code1 ? html`<span class="chip border-2 border-emergency bg-surface text-xs font-bold text-emergency-text">CODE 1</span>` : a.response === 'interaction' ? statusPill('hot_sighting', responseLabel(a.response)) : statusPill('permit_valid', responseLabel(a.response))}
      <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt class="text-neutral-600">When</dt><dd class="font-plate">${formatStamp(a.at)}${a.late ? ' (after the soft Code 1)' : ''}</dd>
        <dt class="text-neutral-600">Where</dt><dd>${where}</dd>
        <dt class="text-neutral-600">Officer</dt><dd class="font-plate">${a.officerNumber || '—'}</dd>
        ${a.note ? html`<dt class="text-neutral-600">Note</dt><dd>${a.note}</dd>` : nothing}
      </dl>
      <p class="mt-2 text-xs text-neutral-700">Logged${backendConfigured() ? ' · sent to CommandMAPS' : ''}</p>
      ${logLinks}
    </section>`;
  };

  /** Re-sighting: within allowance = Pending blue (passive), overstay = amber (officer must act). */
  const comparisonPanel = (c: Comparison): TemplateResult => {
    const o = c.observation;
    const tone = c.overstay ? 'alert' : 'pending';
    return html`<section class="rounded-md border-2 ${TONE_PANEL[tone]} p-4" data-testid="comparison" data-tone=${tone}>
      ${o.redSign ? html`<div class="mb-3">${redSignFace(c.current.meta.restriction ?? { redSign: o.redSign, code: o.restrictionCode })}</div>` : nothing}
      ${c.overstay ? statusPill('overstay', o.redSign ? `${o.limitMinutes} minutes passed` : undefined) : statusPill('within_allowance')}
      <div class="mt-2 flex items-end justify-between gap-3">
        ${plateBadge(o.plate, 'lg')}
        <div class="text-right">
          <p class="text-xs text-neutral-700">Elapsed since scan 1</p>
          <p class="font-plate text-2xl font-bold whitespace-nowrap ${TONE_TEXT[tone]}" data-testid="elapsed">${formatDuration(c.elapsedMs)}</p>
        </div>
      </div>
      <p class="mt-2 text-sm text-neutral-800">
        <span class="font-plate">${o.restrictionCode}</span> allowance ${formatMinutes(o.limitMinutes)}${o.concession ? html` <span data-testid="disability-doubled">(2 × ${formatMinutes(o.concession.baseLimitMinutes)}, disability permit)</span>` : nothing}${o.graceMinutes && !o.redSign ? ` + ${formatMinutes(o.graceMinutes)} grace` : ''} ·
        ${c.remainingMs > 0 ? html`<strong>${formatDuration(c.remainingMs)} remaining</strong>` : html`<strong class="text-alert-strong">exceeded by ${formatDuration(-c.remainingMs)}</strong>`}
      </p>
      <p class="mt-1 text-sm text-neutral-800" data-testid="seen-here">Seen here <span class="font-plate">${formatClock(o.startedAt)}</span></p>
      <div class="mt-4 grid grid-cols-2 gap-3">${evidenceTile('Scan 1', c.first)}${evidenceTile(`Scan ${o.scanCount}`, c.current)}</div>
      ${c.overstay && !result?.dismissedReason
        ? html`<button type="button" class="btn-secondary mt-4 w-full" data-testid="dismiss-alert" @click=${() => { dismissOpen = true; app.update(); }}>${icon('x')} Dismiss offence alert</button>`
        : nothing}
      ${result?.dismissedReason ? nothing : html`<button type="button" class="btn-secondary mt-3 w-full" @click=${resetObservation}>${icon('refresh')} Vehicle moved — restart timing</button>`}
    </section>
    ${resightVehicleCard(c)}`;
  };

  /* Field test 2026-12-08 item 3: make and colour on a re-sighting, inherited from the first sighting. */
  const vehicleShown = (c: Comparison) => {
    const v = sightingVehicle(c.current, c.first);
    return vehicleDraft?.scanId === c.current.id ? vehicleDraft : { scanId: c.current.id, make: v.make ?? '', colour: v.colour ?? '' };
  };

  /** Confirm: the re-sighting, and its first sighting, keep the officer's make and colour. */
  const confirmVehicle = async (c: Comparison) => {
    const v = vehicleShown(c);
    const make = canonicalOption(VEHICLE_MAKES, v.make), colour = canonicalOption(COLOURS, v.colour);
    try {
      const saved = await serialPayment(async () => {
        const out: ScanRecord[] = [];
        for (const id of [...new Set([c.current.id, c.first.id])]) {
          const fresh = await getScan(id);
          if (!fresh) continue;
          const rec: ScanRecord = confirmedVehicle(fresh, make, colour, id === c.first.id ? c.current.id : c.first.id, c.first.id);
          await saveScan(rec);
          out.push(rec);
        }
        return out;
      });
      void logDiag('vehicle_confirm', { plate: c.current.plate, scanId: c.current.id, make, colour, changed: make !== (sightingVehicle(c.current, c.first).make ?? '') || colour !== (sightingVehicle(c.current, c.first).colour ?? '') });
      const cur = saved.find((x) => x.id === c.current.id);
      const first = saved.find((x) => x.id === c.first.id);
      if (result?.comparison && result.saved?.id === c.current.id && cur) result = { ...withSaved(result, cur, undefined), comparison: { ...result.comparison, current: cur, ...(first ? { first } : {}) } };
      vehicleDraft = null;
      app.toast('Make and colour confirmed.', 'info');
    } catch (e) {
      app.toast(`Not saved: ${(e as Error).message}`, 'error');
    }
    app.update();
  };

  const resightVehicleCard = (c: Comparison): TemplateResult => {
    const v = vehicleShown(c);
    const confirmed = c.current.vehicleSource === 'officer' && vehicleDraft?.scanId !== c.current.id;
    const edit = (patch: Partial<{ make: string; colour: string }>) => { vehicleDraft = { ...v, ...patch }; app.update(); };
    return html`<section class="card mt-3" data-testid="resight-vehicle">
      <h3 class="text-sm font-semibold text-neutral-900">Vehicle</h3>
      <p class="mt-1 text-xs text-neutral-600">${confirmed ? 'Confirmed by you.' : 'From the first sighting: edit or confirm.'}</p>
      <div class="mt-2 grid grid-cols-2 gap-3">
        ${comboField({ id: 'resight-make', label: 'Make', value: v.make, options: VEHICLE_MAKES, placeholder: 'e.g. Toyota', onChange: (make) => edit({ make }) })}
        ${comboField({ id: 'resight-colour', label: 'Colour', value: v.colour, options: COLOURS, placeholder: 'e.g. White', onChange: (colour) => edit({ colour }) })}
      </div>
      ${confirmed ? nothing : html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="resight-vehicle-confirm" @click=${() => void confirmVehicle(c)}>${icon('check')} Confirm make and colour</button>`}
    </section>`;
  };

  const statusCard = (kind: StatusKind, title: string, body: TemplateResult | string, testid: string, pillLabel?: string) => {
    const tone = STATUS[kind].tone;
    return html`<section class="rounded-md border-2 ${TONE_PANEL[tone]} p-4" data-testid=${testid} data-tone=${tone}>
      ${statusPill(kind, pillLabel)}
      ${title ? html`<p class="mt-2 text-lg font-bold text-neutral-900">${title}</p>` : nothing}
      <div class="mt-1 wrap-anywhere text-neutral-800">${body}</div>
    </section>`;
  };

  const decisionPanel = (r: ResultState): TemplateResult => {
    const d = r.decision;
    switch (d.kind) {
      case 'timed_exempt': {
        const e = d.hit.entry;
        return statusCard(
          'permit_valid',
          '',
          html`<p>Sighting recorded.</p>
            <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
              <dt class="text-neutral-600">List</dt><dd class="font-semibold">${d.hit.list.name}</dd>
              ${e.label ? html`<dt class="text-neutral-600">Label</dt><dd>${e.label}</dd>` : nothing}
              ${e.permitNo ? html`<dt class="text-neutral-600">Permit</dt><dd class="font-plate">#${e.permitNo}</dd>` : nothing}
              ${hasVehicle(e) ? html`<dt class="text-neutral-600">Vehicle</dt><dd>${describeVehicle(e)}</dd>` : nothing}
              ${e.validFrom || e.validTo ? html`<dt class="text-neutral-600">Valid</dt><dd>${e.validFrom ? formatIsoDate(e.validFrom) : 'any time'} to ${e.validTo ? formatIsoDate(e.validTo) : 'no end date'}</dd>` : nothing}
            </dl>`,
          'result-exempt',
        );
      }
      case 'permit_unconfirmed':
        return statusCard('verify', '', html`<p data-testid="zone-check">${d.tag ? zoneTagText(d.tag) : `No valid permit on record for this zone.${r.dismissedReason ? '' : ' Check the vehicle for a displayed permit.'}`}</p>
          ${r.saved?.fieldPermit ? html`<p class="mt-1 text-sm text-neutral-700" data-testid="field-permit-not-here">Permit <span class="font-plate">${r.saved.fieldPermit.permitNo}</span> added: it does not cover this zone now.</p>` : nothing}
          ${unconfirmedActions(r)}`, 'result-zone-unconfirmed', 'Permit unconfirmed');
      case 'zone_permits':
      case 'timed_permit':
        return statusCard('verify', '', 'Verify permit.', 'result-permit', 'Permit on record');
      case 'timed_flag_check':
        return statusCard('verify', FLAG_MESSAGE[d.flag.kind], 'Check vehicle.', 'result-flag-check', FLAG_LABEL[d.flag.kind]);
      case 'timed_flag_exempt':
        return statusCard('permit_valid', 'Known vehicle confirmed', `${FLAG_LABEL[d.flag.kind]} · no timer`, 'result-flag-confirmed', 'Vehicle confirmed');
      case 'timed_dismissed':
        return statusCard(
          'permit_valid',
          'Alert dismissed earlier today',
          html`${DISMISS_LABEL[d.reason]}${d.observation.closedAt ? html` · <span class="font-plate">${formatClock(d.observation.closedAt)}</span>` : nothing} · no timer`,
          'result-dismissed-earlier',
          'Exempt',
        );
      case 'timed_not_in_force':
        // An imported placeholder: the segment exists but its signs are still to be entered (WF-S26 26a.8, WF-S27 27e).
        if (list?.type === 'timed' && list.noTimedRestrictions && !list.restrictions.length && !d.next)
          return statusCard('not_in_force', 'No time limit here', 'This segment has no timed parking restrictions. Sighting saved to history.', 'result-not-in-force');
        if (isPlaceholderList(list))
          return statusCard(
            'restrictions_to_enter',
            'Restrictions not entered yet',
            'This segment was imported without its parking restrictions. Add them under Edit list, then re-scan. Sighting saved to history.',
            'result-not-in-force',
          );
        return statusCard(
          'not_in_force',
          'Restriction not in force',
          html`<p>${d.next ? html`Next restriction <span class="font-plate">${d.next.restriction.code}</span> from ${formatDateTime(d.next.start)}.` : 'No upcoming restriction found.'} Sighting saved to history.</p>
            ${pending ? html`<p class="mt-1 text-sm text-neutral-600">Captured <span class="font-plate">${formatStamp(pending.meta.capturedAt)}</span></p>` : nothing}`,
          'result-not-in-force',
        );
      case 'section_zone': {
        const { sign, id, place, outside } = d.zone;
        const name = sectionPlaceName(sign);
        const fix = pending?.meta.location;
        const said = pending?.meta.section?.by === 'officer';
        const row = (k: string, v: string) => html`<dt class="text-neutral-600">${k}</dt><dd class="font-semibold">${v}</dd>`;
        return html`<section class="card text-center" data-testid="result-section">
            <p>${signLine(controlLine(sign), controlColour(sign))}</p>
            <div class="mt-3">${plateBadge(r.plate, 'lg')}</div>
            <p class="mt-3 text-lg font-bold text-neutral-900">In the ${name}</p>
            <p class="mt-1 text-sm text-neutral-800">No timer started. Recorded only.</p>
          </section>
          ${resultMap.render({ section: sign.section!, line: kerbLine(), fix, name, testId: 'section-map' })}
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-1 text-sm">
            ${row('Position', `${place.toEnd === null || !fix ? 'No usable GPS' : `±${metres(fix.accuracy)}, ${metres(place.toEnd)} from the nearer end`}${said ? ' · confirmed by you' : ''}`)}
            ${outside ? row('Rest of kerb', `${outside}, does not apply here`) : nothing}
          </dl>
          <button type="button" class="btn-secondary w-full" data-testid="section-not-here" ?disabled=${phase === 'saving'} @click=${() => answerSection(id, false)}>Not in the ${name}</button>`;
      }
      case 'section_ask':
        // Asked before a result is made.
        return html``;
      case 'red_sign':
        return html`<section class="rounded-md border-2 ${TONE_PANEL[r.dismissedReason ? 'active' : 'alert']} p-4" data-testid="result-red-sign">
          ${redSignFace(d.instance.restriction)}
          <p class="mt-3 text-lg font-bold text-neutral-900">${r.dismissedReason ? DISMISS_LABEL[r.dismissedReason] : 'No stopping allowed'}</p>
          <p class="mt-1 text-sm text-neutral-800">Sighting recorded. No timer started.</p>
        </section>`;
      case 'timed_new': {
        const r0 = d.instance.restriction;
        if (r0.redSign && r.observation)
          return html`<section class="rounded-md border-2 ${TONE_PANEL[r.dismissedReason ? 'active' : 'pending']} p-4" data-testid="result-recorded">
            ${redSignFace(r0)}
            <p class="mt-3 text-lg font-bold text-neutral-900">${r.dismissedReason ? DISMISS_LABEL[r.dismissedReason] : `${r.observation.limitMinutes} min timer started`}</p>
            <p class="mt-1 text-sm text-neutral-800">${r.dismissedReason ? 'Sighting recorded. Timer closed.' : noParkingTimesText(r.observation)}</p>
            ${r.dismissedReason ? nothing : allowedToStopButton()}
          </section>`;
        if (r0.paymentOnly) return statusCard('reviewed', 'Paid parking sighting recorded', 'This space requires payment and has no signed time limit.', 'result-recorded');
        const doubled = d.concession === 'disability' && disabilityDoubles(r0.code, r0.description);
        const limit = doubled ? r0.limitMinutes * 2 : r0.limitMinutes;
        const ends = (r.saved?.meta.capturedAt ?? Date.now()) + limit * 60_000;
        return statusCard(
          'timing',
          'First sighting recorded',
          html`<span class="font-plate">${r0.code}</span> · ${formatMinutes(limit)}${doubled ? html` <strong data-testid="disability-doubled">(2 × disability)</strong>` : nothing} · expires <strong class="font-plate">${formatClock(ends)}</strong>`,
          'result-recorded',
        );
      }
      case 'timed_proceed': {
        const r0 = d.then.instance.restriction;
        if (r.dismissedReason && closedByDismissal(r))
          return statusCard('permit_valid', 'Sighting dismissed', html`${DISMISS_LABEL[r.dismissedReason]} · no timer`, 'result-dismissed', 'Dismissed');
        // 1.2: a timing still open elsewhere — Confirm on "Seen elsewhere" starts this one. A ticket
        // or disability dismissal keeps it waiting for that Confirm (disability: 2 × allowance).
        const waiting = !!r.elsewhere?.length && !r.elsewhereConfirmed;
        const limit = d.then.concession === 'disability' ? r0.limitMinutes * 2 : r0.limitMinutes;
        const kept = r.dismissedReason ? html` · ${DISMISS_LABEL[r.dismissedReason]}` : nothing;
        return html`${statusCard('verify', 'Not timed yet', html`<span class="font-plate">${r0.code}</span> · ${formatMinutes(limit)}${kept} · ${waiting ? 'Confirm “Seen elsewhere” to start the timing here.' : 'Proceed starts the timing.'}`, 'result-proceed', r.dismissedReason ? 'Confirm' : waiting ? 'Confirm or dismiss' : 'Proceed or dismiss')}
          ${r.dismissedReason && waiting ? nothing : html`<div class="mt-3 grid ${waiting || r.dismissedReason ? 'grid-cols-1' : 'grid-cols-2'} gap-3">
            ${waiting ? nothing : html`<button type="button" class="btn-primary" data-testid="proceed-timing" ?disabled=${phase === 'saving'} @click=${() => void proceedTiming()}>${icon('check')} Proceed</button>`}
            ${r.dismissedReason ? nothing : html`<button type="button" class="btn-secondary" data-testid="dismiss-sighting" ?disabled=${phase === 'saving'} @click=${() => { dismissOpen = true; app.update(); }}>${icon('x')} Dismiss</button>`}
          </div>`}`;
      }
      case 'timed_resighting':
        if (d.observation.paymentOnly) return statusCard('reviewed', 'Paid parking re-sighting', 'This space requires payment and has no signed time limit.', 'result-resighting');
        return r.comparison ? comparisonPanel(r.comparison) : statusCard(d.overstay ? 'overstay' : 'within_allowance', 'Re-sighting', `Elapsed ${formatDuration(d.elapsedMs)}.`, 'result-resighting');
      case 'timed_possible': {
        // WF-S28 28b/28c: this scan and each candidate's scan 1 side by side, one row per candidate.
        const here = cropUrl || frameUrl;
        const n = d.candidates.length;
        return html`<section class="rounded-md border-2 ${TONE_PANEL.alert} p-4" data-testid="result-possible" data-tone="alert">
          ${statusPill('verify', n > 1 ? `Verify · ${n} candidates` : 'Verify')}
          <p class="mt-2 text-lg font-bold text-neutral-900">Possible earlier sighting</p>
          <p class="mt-1 text-sm text-neutral-800">Compare and choose.</p>
          <figure class="mt-3">
            <figcaption class="mb-1 text-xs font-semibold text-neutral-700">This scan</figcaption>
            ${here ? viewable(html`<img src=${here} alt="This scan" class="aspect-[3/1] w-full rounded-md border border-neutral-200 bg-black object-contain" />`, () => void openFullFrame('Whole frame of this scan')) : nothing}
            <div class="mt-1 flex items-center justify-between gap-2">${plateBadge(r.plate, 'md')}<span class="font-plate text-xs text-neutral-700">${pending ? formatClock(pending.meta.capturedAt) : ''}</span></div>
          </figure>
          <ul class="mt-3 grid gap-3">
            ${d.candidates.map((o) => {
              const s = r.possibleFirsts.get(o.id);
              return html`<li class="rounded-md border border-neutral-200 bg-surface p-3" data-testid="possible-candidate">
                <p class="mb-1 text-xs font-semibold text-neutral-700">Scan 1 of timing</p>
                ${s ? viewable(html`<img src=${urls.get(s.thumb)} alt="Scan 1 of ${o.plate}" class="aspect-[3/1] w-full rounded-md border border-neutral-200 bg-black object-contain" />`, () => viewer.open(urls.get(s.image), `Scan 1 of ${o.plate}`), 'open-scan1-photo') : nothing}
                <div class="mt-1 flex flex-wrap items-center justify-between gap-2">
                  ${plateBadge(o.plate, 'md')}
                  <span class="text-xs text-neutral-700">First seen <span class="font-plate">${formatClock(o.startedAt)}</span> · ${formatDuration((pending?.meta.capturedAt ?? Date.now()) - o.startedAt)} ago</span>
                </div>
                <button type="button" class="btn-primary mt-3 w-full" data-testid="possible-same" @click=${() => void resolvePossible(o)}>${icon('check')} Same vehicle — confirm ${o.plate}</button>
              </li>`;
            })}
          </ul>
          <button type="button" class="btn-secondary mt-3 w-full" data-testid="possible-different" @click=${() => void resolvePossible(null)}>Different vehicle — record new</button>
          <button type="button" class="btn-ghost mt-1 w-full" data-testid="possible-edit" @click=${editFromResult}>${icon('edit')} Edit plate</button>
        </section>`;
      }
      case 'hot_match':
        return statusCard('hot_sighting', 'Sighting recorded', 'Evidence saved to hot list.', 'result-hot');
      case 'hot_none':
        if (isNoList(r.saved?.listId))
          return r.hotHits.length ? statusCard('reviewed', 'Scan recorded', 'Check only. No timer started.', 'result-no-list')
            : statusCard('not_on_list', 'Not on a hot list', 'Check only. No timer started.', 'result-no-list', 'No match');
        return statusCard('not_on_list', 'No hot-list match', `${r.plate} is not on any hot list.`, 'result-hot-none', 'No match');
      case 'allow_member': {
        const entry = d.hit.entry;
        const details = [entry.label, entry.permitNo, entry.validTo ? `Valid to ${formatIsoDate(entry.validTo)}` : ''].filter(Boolean);
        return statusCard(d.validNow ? 'on_list' : 'not_valid', '', details.join(' · '), 'result-allow',
          d.validNow ? 'On allow list' : 'Permit not current');
      }
      case 'allow_none':
        return statusCard(
          'not_on_list',
          'Not on this allow list',
          html`${d.possible.length ? html`Similar: ${d.possible.map((e) => html`${plateBadge(e.plate, 'sm')} `)}` : nothing}
            <button type="button" class="btn-secondary mt-3 w-full" @click=${() => app.navigate(`/list/${listId}/edit?plate=${encodeURIComponent(r.plate)}`)}>${icon('plus')} Add ${r.plate} to this list</button>`,
          'result-allow-none',
        );
    }
  };

  /**
   * 701 / 702 offer: amber, with the offence code chip and the locked time from (WF-S30). Time first:
   * past the allowance it is 701 whatever the payment state; 702 only within the allowance. The
   * officer only ever sees 702 for a payment offence — the internal 702e split is derived (25/11/2026).
   */
  const offerCard = (offer: OffenceOffer): TemplateResult => offer.code === '621' ? html`<section class="rounded-md border-2 border-alert bg-alert-bg p-4" data-testid="offence-offer" data-code="621">
    <span class="chip border-2 border-alert bg-surface font-plate text-xs font-semibold text-alert-strong" data-testid="offence-chip">${offenceChipText(offer)}</span>
    <div class="mt-3 grid gap-3">${noParkingActions(offer)}</div>
  </section>` : html`<section class="rounded-md border-2 border-alert bg-alert-bg p-4" data-testid="offence-offer" data-code=${offer.code}>
    <div class="flex flex-wrap items-center gap-2">${statusPill('overstay', `${offer.code} eligible`)}
      <span class="chip border-2 border-alert bg-surface font-plate text-xs font-semibold text-alert-strong" data-testid="offence-chip">${offenceChipText(offer)}</span></div>
    <p class="mt-2 text-sm text-neutral-800">${offer.basis === 'no_payment_found'
      ? offer.internalVariant === 'expired_session' ? 'Paid session ended' : 'No payment found'
      : offer.basis === 'paid_to_passed' ? `Paid to + ${PAID_TO_GRACE_MINUTES} min passed` : 'Allowance exceeded'} · offence time <span class="font-plate">${formatClock(offer.offenceAt)}</span></p>
    ${issueButton(offer)}
    ${offer.code === '702' && !result?.dismissedReason && result?.saved
      ? html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="dismiss-no-payment" @click=${() => { dismissOpen = true; app.update(); }}>${icon('x')} Dismiss · choose a reason</button>`
      : nothing}
  </section>`;

  /** Saved payment check block (30b.3, 30c.2). */
  const paymentBlock = (p: PaymentCheck, at = pending?.meta.capturedAt ?? Date.now()): TemplateResult => html`<section class="rounded-md border border-neutral-200 bg-surface p-4 shadow-sm" data-testid="payment-saved">
    ${p.status === 'paid' ? at >= (p.paidTo ?? Infinity) ? statusPill('overstay', 'Paid session expired') : statusPill('permit_valid', 'Paid') : statusPill('overstay', 'No valid payment')}
    <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
      <dt class="text-neutral-600">Checked in</dt><dd>${SOURCE_LABEL[p.source]}${p.sourceRef ? html` <span class="font-plate">${p.sourceRef}</span>` : nothing}</dd>
      ${p.paidFrom !== undefined || p.paidTo !== undefined ? html`<dt class="text-neutral-600">Paid</dt><dd class="font-plate">${p.paidFrom !== undefined ? formatDateTime(p.paidFrom) : '—'} → ${p.paidTo !== undefined ? formatDateTime(p.paidTo) : '—'}</dd>` : nothing}
      <dt class="text-neutral-600">Entered</dt><dd><span class="font-plate">${p.checkedBy || '—'}</span> · <span class="font-plate">${formatClock(p.checkedAt)}</span></dd>
    </dl>
  </section>`;

  /** 30a: the payment check form on a first sighting in a paid space. */
  const paymentForm = (): TemplateResult => {
    const r0 = result?.decision.kind === 'timed_new' ? result.decision.instance.restriction : undefined;
    return paymentCheckForm({
      form: payForm,
      payment: pending?.meta.payment,
      ...(r0 ? { code: r0.code } : {}),
      busy: phase === 'saving',
      onChange: (f) => { payForm = f; app.update(); },
      onSave: () => void savePaymentCheck(),
      onCancel: () => { manualOpen = false; payForm = emptyPayForm(); app.update(); },
    });
  };

  const paymentCard = (r: ResultState): TemplateResult | typeof nothing => {
    const lines = paymentLines(pending?.meta.payment);
    if (!['timed_new', 'timed_resighting'].includes(r.decision.kind) || !lines.length) return nothing;
    const overstay = r.decision.kind === 'timed_resighting' && r.decision.overstay;
    // The numbers tied to the restriction in force (pending.meta.payment is already narrowed to it).
    const enforced = pending?.meta.restriction ?? undefined;
    return html`<section class="rounded-md border p-4 shadow-sm ${overstay ? 'border-2 border-alert bg-surface' : 'border-neutral-200 bg-surface'}" data-testid="payment-check">
      <h2 class="flex items-center gap-2 text-md font-semibold text-neutral-900">${overstay ? html`<span class="text-alert-strong">${icon('alert')}</span>` : icon('info', 'h-5 w-5 text-neutral-600')} Check payment before enforcing${isPaidBy(enforced) ? html` · <span class="font-plate">${enforced.code}</span>` : nothing}</h2>
      <ul class="mt-2 grid gap-1">${lines.map((line) => html`<li class="font-plate text-sm text-neutral-800">${line}</li>`)}</ul>
    </section>`;
  };

  const hm = (ms: number) => formatClock(ms).slice(0, 5);
  const refLabel = (src: PaymentSource, ref?: string) => html`${SOURCE_LABEL[src]}${ref ? html` <span class="font-plate">${ref}</span>` : nothing}`;
  const SIDE_SHORT: Record<string, string> = { north: 'N side', south: 'S side', east: 'E side', west: 'W side', odd: 'odd side', even: 'even side' };

  /**
   * WF-S30 rev B: the automatic lookup result on the scan card (30a.3, 30b.2, 30c.2, 30d.2, 30e.2,
   * 30i.2–3), the manual-check fallback (30g) and the approval when they disagree (30j).
   */
  const lookupCard = (r: ResultState): TemplateResult | typeof nothing => {
    const s = r.saved;
    if (!s) return nothing;
    const l = s.paymentLookup;
    const manualButton = (primary: boolean) => manualOpen
      ? nothing
      : html`<button type="button" class="${primary ? 'btn-secondary' : 'btn-ghost'} mt-3 w-full" data-testid="pay-manual-open" @click=${() => { manualOpen = true; payForm = emptyPayForm(); app.update(); }}>${icon('edit')} Record manual check</button>`;
    if (s.paymentConflict && s.payment && s.paymentAlt) {
      const side = (p: PaymentCheck, title: string, method: 'lookup' | 'manual') => html`<div class="rounded-md border border-neutral-200 p-3" data-testid="pay-approve-${method}">
        <p class="text-xs font-semibold tracking-[0.04em] text-neutral-600 uppercase">${title}</p>
        <p class="mt-1">${p.status === 'paid' ? statusPill('permit_valid', 'Paid') : statusPill('overstay', 'No payment found')}</p>
        ${p.paidTo !== undefined ? html`<p class="mt-1 font-plate text-sm">${p.paidFrom !== undefined ? hm(p.paidFrom) : '—'} → ${hm(p.paidTo)}</p>` : nothing}
        <p class="mt-1 text-xs text-neutral-600">${refLabel(p.source, p.sourceRef)} · <span class="font-plate">${hm(p.checkedAt)}</span>${method === 'manual' ? html` · officer <span class="font-plate">${p.checkedBy || '—'}</span>` : ' · automatic'}</p>
        <button type="button" class="btn-secondary mt-2 w-full" data-testid="pay-approve" data-method=${method} ?disabled=${phase === 'saving'} @click=${() => void approvePayment(method)}>Use this result</button>
      </div>`;
      const lookupP = s.payment.method === 'lookup' ? s.payment : s.paymentAlt;
      const manualP = lookupP === s.payment ? s.paymentAlt : s.payment;
      return html`<section class="rounded-md border-2 border-alert bg-surface p-4" data-testid="payment-approval">
        <div class="flex flex-wrap items-center gap-2">${statusPill('verify', 'Approval required')}<h2 class="font-semibold text-neutral-900">Payment results disagree</h2></div>
        <p class="mt-2 text-sm text-neutral-800">Check plate <span class="font-plate font-semibold">${s.plate}</span> (<a class="link" href="#/record/${s.id}">edit</a>), then choose.</p>
        <div class="mt-3 grid grid-cols-2 gap-2">${side(lookupP, 'Automatic lookup', 'lookup')}${side(manualP, 'Your check', 'manual')}</div>
      </section>`;
    }
    if (lookupFor === s.id && !l) {
      return html`<section class="card text-sm" data-testid="payment-lookup" data-state="running">${statusPill('timing', 'Checking payment')}</section>`;
    }
    const auto = l ? html`<p class="mt-1 text-xs text-neutral-600">Lookup automatic · <span class="font-plate">${hm(l.at)}</span></p>` : nothing;
    const approved = s.payment?.approved ? html`<p class="mt-1 text-xs text-neutral-600" data-testid="pay-approved">Approved: ${s.payment.approved.method === 'lookup' ? 'automatic lookup' : 'manual check'} · officer <span class="font-plate">${s.payment.approved.by || '—'}</span></p>` : nothing;
    let body: TemplateResult;
    if (s.payment?.method !== 'lookup' && s.payment) {
      // The officer's check leads (no lookup answer, or both agree).
      body = html`${paymentBlock(s.payment)}${l && l.state !== 'unchecked' ? html`<p class="mt-2 text-xs text-neutral-600">Lookup agrees</p>` : nothing}${approved}`;
      return html`<div data-testid="payment-lookup" data-state=${l?.state ?? 'manual'}>${body}${manualButton(false)}</div>`;
    }
    // No number to look up (a payment-only sign whose number is not known): the officer's check only.
    if (!l && !paymentRefs(pending?.meta.payment).length && pending?.meta.restriction?.paymentOnly) {
      return html`<div data-testid="payment-lookup" data-state="manual">${paymentCard(r)}${manualButton(true)}</div>`;
    }
    if (!l) return paymentCard(r);
    switch (l.state) {
      case 'paid': {
        const o = offerTiming(r);
        body = html`${statusPill('permit_valid', 'Paid')}
          <p class="mt-2 text-sm">${refLabel(l.session!.source, l.session!.sourceRef)} · <span class="font-plate">${hm(l.session!.paidFrom)} → ${hm(l.session!.paidTo)}</span></p>
          ${o && paidBeyondAllowance(o, l.session!.paidTo) ? html`<p class="mt-1 text-sm font-semibold text-alert-strong" data-testid="paid-beyond-allowance">Time limit applies · 701 from <span class="font-plate">${hm(allowanceEnd(o))}</span></p>` : nothing}`;
        break;
      }
      case 'expired':
        body = html`${statusPill('overstay', 'Paid session expired')}
          <p class="mt-2 text-sm">${refLabel(l.session!.source, l.session!.sourceRef)} · paid <span class="font-plate">${hm(l.session!.paidFrom)} → ${hm(l.session!.paidTo)}</span></p>`;
        break;
      case 'not_found':
        body = html`${statusPill('overstay', 'No payment found')}
          <p class="mt-2 font-plate text-sm">${paymentRefs(pending?.meta.payment).join(', ')}</p>`;
        break;
      case 'no_valid_here': {
        const v = l.lastValidPayment!;
        body = html`${statusPill('overstay', 'No valid payment')}
          <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm" data-testid="last-valid-payment">
            <dt class="text-neutral-600">Last valid payment</dt><dd>${refLabel(v.source, v.sourceRef)}${v.segmentId ? html` · segment <span class="font-plate">${v.segmentId}</span>` : nothing}${v.side ? ` · ${SIDE_SHORT[v.side] ?? v.side}` : ''}</dd>
            <dt class="text-neutral-600">Paid</dt><dd class="font-plate">${hm(v.paidFrom)} → ${hm(v.paidTo)}</dd>
          </dl>
`;
        break;
      }
      default:
        body = html`${statusPill('overstay', 'PAYMENT API OFFLINE')}
          <p class="mt-2 text-sm font-semibold text-neutral-900">Manual payment check required</p>
          <ul class="mt-2 grid gap-1">${paymentLines(pending?.meta.payment).map((line) => html`<li class="font-plate text-sm text-neutral-800">${line}</li>`)}</ul>`;
    }
    const unchecked = l.state === 'unchecked';
    return html`<section class="rounded-md border p-4 shadow-sm ${unchecked || l.state !== 'paid' ? 'border-2 border-alert bg-surface' : 'border-neutral-200 bg-surface'}" data-testid="payment-lookup" data-state=${l.state}>
      ${body}${unchecked ? nothing : auto}${approved}${manualButton(unchecked)}
    </section>`;
  };

  /** The offence for a timing at this scan; a 702 waits while two payment results disagree (30j.1). */
  /**
   * The offence for a timing at this scan. 701 never depends on payment. A 702 needs a payment
   * result on this scan (lookup or manual) that is not in dispute: not while the lookup runs, not
   * when it gave no answer, never from an earlier scan's result alone (30b, 30j.1).
   */
  const offerAt = (r: ResultState, o: Observation, at: number): OffenceOffer | null => {
    const off = offenceFor(o, at);
    if (off?.code !== '702') return off;
    const s = r.saved;
    return s?.payment && !s.paymentConflict && lookupFor !== s.id ? off : null;
  };

  /** The offer the current result supports now, for the hand-off (re-checked at Start). */
  const currentOffer = (r = result): OffenceOffer | null => {
    if (!r || !pending || closedByDismissal(r)) return null;
    if (r.decision.kind === 'permit_unconfirmed') return r.saved && openPermitSighting(r.saved) ? permitZoneOffer(r.saved.meta.capturedAt) : null;
    const o = offerTiming(r);
    if (!o) return null;
    return offerAt(r, o, pending.meta.capturedAt);
  };

  const sameOffer = (a: OffenceOffer | null, b: OffenceOffer) => a?.code === b.code
    && a.timeFrom === b.timeFrom && a.basis === b.basis && a.internalVariant === b.internalVariant;

  /** Payment and offences on the result (WF-S30 rev B). */
  const paymentSection = (r: ResultState): TemplateResult | typeof nothing => {
    const at = pending?.meta.capturedAt ?? Date.now();
    const manual = manualOpen ? paymentForm() : nothing;
    if (r.decision.kind === 'timed_new') {
      if (r.observation?.paymentWaived) return html`<section class="card text-sm" data-testid="payment-waived">${statusPill('permit_valid', 'No payment required')} <span class="ml-1">${r.observation.paymentWaived === 'ticket' ? 'Ticket displayed' : 'Foreshore permit displayed'} — time limits apply.</span></section>`;
      if (r.decision.concession === 'disability' || !isPaidSpace()) return nothing;
      const offer = r.observation ? offerAt(r, r.observation, at) : null;
      return html`${offer ? offerCard(offer) : nothing}${lookupCard(r)}${manual}`;
    }
    if (r.decision.kind === 'timed_resighting') {
      const obs = r.comparison?.observation ?? r.decision.observation;
      const offer = closedByDismissal(r) ? null : offerAt(r, obs, at);
      const paid = !obs.concession && !obs.paymentWaived && isPaidSpace();
      return html`${offer ? offerCard(offer) : nothing}${paid ? lookupCard(r) : nothing}${paid ? manual : nothing}
        ${obs.payment?.status === 'paid' && !obs.concession && !obs.paymentWaived
          ? html`<section class="card" data-testid="payment-topup">
              <p class="text-sm">Paid to <span class="font-plate">${obs.payment.paidTo !== undefined ? formatClock(obs.payment.paidTo).slice(0, 5) : '—'}</span> (on this timing)</p>
              ${paidBeyondAllowance(obs, obs.payment.paidTo) ? html`<p class="mt-1 text-sm font-semibold text-alert-strong" data-testid="paid-beyond-allowance">Time limit applies · 701 from <span class="font-plate">${hm(allowanceEnd(obs))}</span></p>` : nothing}
              ${topUp.open
                ? html`<div class="mt-2 grid grid-cols-[1fr_auto] items-end gap-2">
                    <label><span class="field-label">New paid to</span><input type="time" class="field font-plate" data-testid="topup-to" .value=${topUp.paidTo} @input=${(e: Event) => (topUp = { ...topUp, paidTo: (e.target as HTMLInputElement).value })} /></label>
                    <button type="button" class="btn-primary" data-testid="topup-save" @click=${() => void saveTopUp()}>Save</button>
                  </div>
                  <label class="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="topup-ends-tomorrow" .checked=${topUp.endsTomorrow} @change=${(e: Event) => (topUp = { ...topUp, endsTomorrow: (e.target as HTMLInputElement).checked })} /> Ends tomorrow (runs past midnight)</label>${topUp.error ? html`<div class="mt-2">${banner('alert', topUp.error)}</div>` : nothing}`
                : html`<button type="button" class="btn-secondary mt-2 w-full" data-testid="topup-open" @click=${() => { topUp = { open: true, paidTo: '', endsTomorrow: false, error: '' }; app.update(); }}>Payment extended — update paid to</button>`}
            </section>`
          : nothing}`;
    }
    return paymentCard(r);
  };

  /** Issue infringement hand-off (WF-S31); hidden without an EnforcementMAPS host (IR-3). */
  const issueButton = (offer: OffenceOffer): TemplateResult | typeof nothing => {
    if (!canIssueInfringement() || !result?.saved || result.saved.infringement?.status === 'issued') return nothing;
    // IR-7: in a paid space, only once the payment check is saved.
    if (offer.code === '702' && !result.saved.payment) return nothing;
    if (result.saved.captureMethod === 'typed' && !result.comparison?.first.image.size)
      return html`<p class="mt-2 text-sm">Capture a photo before issuing an infringement.</p>`;
    // 30j.1: no infringement of any code while two payment results disagree.
    if (result.saved.paymentConflict) return nothing;
    return html`<button type="button" class="btn-primary mt-3 w-full" data-testid="issue-infringement" @click=${() => openHandoff(offer)}>${issueLockedMs(offer, Date.now()) ? 'Prepare' : 'Issue'} infringement · ${offer.code} →</button>`;
  };

  /* ───────────── Red signs: Clearway, No Stopping, No Parking (owner 27/12/2026) ───────────── */

  /** The sign as it stands on the kerb: red on white. */
  const redSignFace = (r: Pick<TimedRestriction, 'redSign' | 'code'> & Partial<TimedRestriction>): TemplateResult => html`<div class="rounded-md border-4 border-sign-red bg-sign-face px-3 py-2 text-center text-sign-red" data-testid="red-sign" data-sign=${r.redSign ?? ''}>
    <p class="text-2xl font-extrabold tracking-wide text-sign-red">${signName(r).toUpperCase()}</p>
    ${r.days ? html`<p class="font-plate text-sm font-semibold text-sign-red">${signHours(r as TimedRestriction)}</p>` : nothing}
  </div>`;

  const closeRedSign = () => { redSignClosed = result?.saved?.id ?? null; app.update(); };

  const noParkingTimesText = (o: Observation) => html`First seen <span class="font-plate">${formatClock(o.startedAt)}</span> · time ends <span class="font-plate">${formatClock(allowanceEnd(o))}</span> · can issue from <span class="font-plate" data-testid="can-issue-from">${formatClock(issueOpensAt(o)!)}</span>`;

  const allowedToStopButton = (): TemplateResult => html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="allowed-to-stop" ?disabled=${phase === 'saving'} @click=${() => { closeRedSign(); void dismissAlert('allowed_to_stop'); }}>Allowed to stop · dismiss</button>`;

  /** Prepare from the time allowed to stop; issuing and the official warning open at 5 minutes. */
  const noParkingActions = (offer: OffenceOffer): TemplateResult => {
    const left = issueLockedMs(offer, Date.now());
    const canIssue = canIssueInfringement();
    const locked = (testid: string, text: string) => html`<button type="button" class="btn-secondary w-full" data-testid=${testid} disabled>${icon('lock')} ${text} <span class="font-plate">${formatCountdown(left)}</span></button>`;
    const noOfficer = left ? null : warningBlocked(officerNumber(settings().officerNumber), offer);
    return html`${issueButton(offer)}
      ${left && canIssue ? locked('issue-locked', 'Issue opens in') : nothing}
      ${left ? locked('warning-locked', 'Official warning in')
        : html`<button type="button" class="btn-secondary w-full" data-testid="np-warning" ?disabled=${phase === 'saving' || !!noOfficer} @click=${() => void dismissOffence('warning')}>Official warning</button>
          ${noOfficer ? html`<p class="text-sm text-neutral-700">${noOfficer}</p>` : nothing}`}
      <button type="button" class="btn-secondary w-full" data-testid="np-driver-returned" ?disabled=${phase === 'saving'} @click=${() => void dismissOffence('driver_returned')}>Driver returned</button>`;
  };

  /** The red-sign pop-up this result still has to show, if any. */
  const redSignOpen = (r: ResultState | null): 'stop' | 'started' | 'passed' | null => {
    if (!r?.saved || phase !== 'result' && phase !== 'saving' || redSignClosed === r.saved.id || r.dismissedReason || r.saved.infringement?.status === 'issued') return null;
    if (r.decision.kind === 'red_sign') return 'stop';
    if (r.decision.kind === 'timed_new' && r.observation?.redSign) return 'started';
    return r.comparison?.observation.redSign && r.comparison.overstay ? 'passed' : null;
  };

  const redSignSheet = (r: ResultState): TemplateResult | typeof nothing => {
    const open = redSignOpen(r);
    // The hand-off, position check and reasons have their own sheets.
    if (!open || dismissOpen || handoffOffer || positionAsk || mustAcknowledge(r)) return nothing;
    const now = Date.now();
    const plate = html`<div class="mt-3">${plateBadge(r.plate, 'lg')}</div>`;
    const facts = (rows: [string, TemplateResult | string][]) => html`<dl class="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-neutral-200 pt-3 text-sm">${rows.map(([k, v]) => html`<dt class="text-neutral-600">${k}</dt><dd class="text-right font-semibold">${v}</dd>`)}</dl>`;
    const at = (ms: number) => html`<span class="font-plate">${formatClock(ms)}</span>`;
    const sheet = (o: { pill: TemplateResult; title: string; body: TemplateResult; actions: TemplateResult }) => decisionSheet({ testid: 'red-sign-sheet', ...o, onClose: closeRedSign });
    if (r.decision.kind === 'red_sign') {
      const i = r.decision.instance;
      return sheet({
        pill: html`${redSignFace(i.restriction)}${statusPill('overstay', signUntil(i, now))}`,
        title: 'No stopping allowed',
        body: html`<p>No time allowance. No timer started.</p>${plate}${facts([['Seen', at(r.saved!.meta.capturedAt)], ['Permits', 'Do not exempt here']])}`,
        actions: html`<button type="button" class="btn-primary w-full" data-testid="red-sign-keep" @click=${closeRedSign}>Keep record</button>
          ${allowedToStopButton()}
          ${i.restriction.redSign === 'clearway' ? html`<p class="text-sm text-neutral-600">Allowed on a clearway: a bus, taxi or rideshare picking up or dropping off passengers.</p>` : nothing}`,
      });
    }
    const o = r.comparison?.observation ?? r.observation!;
    const sign = redSignFace(r.saved!.meta.restriction ?? { redSign: o.redSign, code: o.restrictionCode });
    if (open === 'started') {
      const left = allowanceEnd(o) - now;
      return sheet({
        pill: html`${sign}${statusPill('timing', `${o.limitMinutes} min timer started`)}`,
        title: left > 0 ? `${formatCountdown(left)} left` : 'Time ended',
        body: html`<p>${left > 0 ? html`Time ends at ${at(allowanceEnd(o))}` : 'Scan the vehicle again if it is still here.'}</p>${plate}
          ${facts([['First seen', at(o.startedAt)], ['Can issue from', html`<span data-testid="can-issue-from">${at(issueOpensAt(o)!)}</span>`], ['Permits', 'Do not exempt here']])}`,
        actions: html`<button type="button" class="btn-primary w-full" data-testid="red-sign-ok" @click=${closeRedSign}>OK</button>${allowedToStopButton()}`,
      });
    }
    const offer = currentOffer(r);
    if (!offer) return nothing;
    const left = issueLockedMs(offer, now);
    return sheet({
      pill: html`${sign}${statusPill('overstay', `${left ? o.limitMinutes : o.limitMinutes + o.graceMinutes} minutes passed`)}`,
      title: `${formatDuration(now - o.startedAt)} since the first scan`,
      body: html`${plate}${facts([['First seen', at(o.startedAt)], ['Seen again', at(r.saved!.meta.capturedAt)],
        left ? ['Can issue from', at(offer.issueFrom!)] : ['Offence', '621 · No Parking']])}`,
      actions: html`${noParkingActions(offer)}
        ${left ? nothing : html`<button type="button" class="btn-secondary w-full" @click=${resetObservation}>${icon('refresh')} Vehicle moved · restart timer</button>`}`,
    });
  };

  /** A countdown is on screen: redraw each second. */
  const redSignCounting = (): boolean => phase === 'result' && !!result
    && (redSignOpen(result) !== null || issueLockedMs(currentOffer(), Date.now() - 1_500) > 0);

  /**
   * Open the hand-off: vehicle details pre-filled from an exact hot-list or permit entry for this
   * plate (the officer confirms), never from a look-alike.
   */
  const openHandoff = async (offer: OffenceOffer) => {
    const scan = result?.saved;
    const obs = result ? offerTiming(result) : undefined;
    if (!scan) return;
    // Field test 2026-12-07 1.4: an overstay goes on to the wizard only after "Same position?" → Yes.
    if (needsPositionCheck(scan)) {
      positionAsk = offer;
      app.update();
      return;
    }
    const plate = scan.plate;
    const key = plateKey(plate);
    const hot = result?.hotHits.find((h) => h.strength === 'exact' && h.entry.key === key)?.entry;
    const permit = hot ? undefined : (await getAllowLists()).flatMap((a) => a.entries).find((e) => e.key === key);
    const [firstScan, stored] = await Promise.all([obs && obs.firstScanId !== scan.id ? getScan(obs.firstScanId) : undefined, getScan(scan.id)]);
    if (disposed || result?.saved?.id !== scan.id || result.saved.key !== key || result.saved.paymentConflict || !sameOffer(currentOffer(), offer)) return;
    // Registered details win; captured make, colour and state fill the gaps.
    // 8 Dec item 3: a re-sighting's make and colour are the first sighting's (or the officer's).
    // A make read since this result opened is on the stored record.
    const read = sightingVehicle(withReadMake(result.saved, stored?.vehicleRead?.make ?? '', stored?.vehicleRead?.makeSource), firstScan);
    if (vehicleDraft?.scanId === scan.id) Object.assign(read, { make: canonicalOption(VEHICLE_MAKES, vehicleDraft.make), colour: canonicalOption(COLOURS, vehicleDraft.colour) });
    const start = handoffVehicleFrom((hot ?? permit) as Partial<VehicleDetails> | undefined, read);
    handoffFromScan = start.fromScan;
    handoffVehicle = start.vehicle;
    plateSecond = '';
    handoffOffer = offer;
    void logAudit('infringement_offer', { view: 'scan', plate, scanId: scan.id, observationId: obs?.id, listId: scan.listId, offence: offer.code, basis: offer.basis, variant: offer.internalVariant, fromScan: handoffFromScan });
    app.update();
  };

  /** 1.4: the officer's answer is kept on the overstay record (evidence and hand-off). */
  const answerPosition = async (same: boolean) => {
    const offer = positionAsk;
    const r = result;
    positionAsk = null;
    if (!offer || !r?.saved) return app.update();
    try {
      const fresh = await getScan(r.saved.id);
      if (!fresh) throw new Error('Record not found.');
      const saved: ScanRecord = { ...fresh, positionCheck: { answer: same ? 'same' : 'moved', at: Date.now() } };
      await saveScan(saved);
      result = { ...r, saved, ...(r.comparison ? { comparison: { ...r.comparison, current: saved } } : {}) };
      void logDiag('position_check', { plate: saved.plate, listId: saved.listId, scanId: saved.id, samePosition: same, offence: offer.code });
      if (same) await openHandoff(offer);
      else app.toast('Moved position · no infringement.', 'info');
    } catch (e) {
      app.toast(`Not saved: ${(e as Error).message}`, 'error');
    }
    app.update();
  };

  const positionSheet = (offer: OffenceOffer): TemplateResult =>
    positionCheckSheet({ offer, onAnswer: (same) => void answerPosition(same), onClose: () => { positionAsk = null; app.update(); } });

  /** The timing an offer is about (resighting or a first sighting with its payment check). */
  const offerTiming = (r: ResultState): Observation | undefined =>
    r.decision.kind === 'timed_resighting' ? (r.comparison?.observation ?? r.decision.observation) : r.observation;

  /** 31a.4 Start: build the pre-fill and open the EnforcementMAPS wizard; store the result back. */
  const startInfringement = async () => {
    if (handoffOffer?.code === '728') return startPermitZoneInfringement();
    const start = host()?.startInfringement;
    const r = result;
    const offer = handoffOffer;
    const obs = r ? offerTiming(r) : undefined;
    if (!start || !r?.saved || !offer || !obs || !list || list.type !== 'timed' || phase !== 'result') {
      // A Start tap that does nothing is recorded with what was missing.
      const missing = Object.entries({ host: !start, sighting: !r?.saved, offer: !offer, timing: !obs, list: !list || list.type !== 'timed', phase: phase !== 'result' }).filter(([, m]) => m).map(([k]) => k);
      void logAudit('infringement_error', { view: 'scan', plate: r?.saved?.plate, scanId: r?.saved?.id, stage: 'prepare', message: 'not ready', missing, phase });
      return;
    }
    const shown = r.saved;
    const currentList = list;
    phase = 'saving';
    handoffOffer = null;
    app.update();
    const ids = { view: 'scan', plate: shown.plate, scanId: shown.id, observationId: obs.id, listId: currentList.id };
    let handoffId: string | undefined;
    let issuedNumber: string | undefined;
    let stage: 'prepare' | 'wizard' | 'store' = 'prepare';
    try {
      const handoff = await serialPayment(async () => {
        const scan = await getScan(shown.id);
        const timing = scan?.observationId === obs.id ? await getObservation(obs.id) : undefined;
        if (!scan || scan.key !== shown.key || timing?.status !== 'active' || (scan.infringement && scan.infringement.status !== 'cancelled'))
          throw new Error('The sighting changed. Review it again.');
        const fresh = withSaved(r, scan, timing);
        result = fresh;
        if (scan.paymentConflict) throw new Error('Choose a payment result first.');
        if (!sameOffer(currentOffer(fresh), offer)) throw new Error('The offence changed. Review the current payment result.');
        const firstScan = timing.firstScanId !== scan.id ? await getScan(timing.firstScanId) : undefined;
        const sightings = offer.internalVariant === 'expired_session' ? await getScansForObservation(timing.id) : undefined;
        return buildHandoff({
          handoffId: crypto.randomUUID(), list: currentList, observation: timing, scan, firstScan, sightings, offer,
          officerNumber: officerNumber(settings().officerNumber), device: navigator.userAgent,
          vehicle: handoffVehicle, plateSecondEntry: { plate: plateSecond, at: Date.now() },
        });
      });
      if (disposed) return;
      handoffId = handoff.handoffId;
      // Before the wizard: no number is allocated for a hand-off the host would reject.
      await assertHostAcceptsHandoff(host(), handoff);
      void logAudit('infringement_start', { ...ids, handoffId, offence: offer.code, basis: offer.basis, variant: offer.internalVariant, officerNumber: handoff.officerNumber, vehicle: handoffVehicle });
      stage = 'wizard';
      const startedAt = Date.now();
      const res = await start(handoff);
      void logAudit('infringement_result', { ...ids, handoffId, status: res.status, number: res.number, offenceCode: res.offenceCode, offenceOverridden: !!res.offenceCode && res.offenceCode !== offer.code, sync: res.sync, ms: Date.now() - startedAt });
      issuedNumber = res.number;
      stage = 'store';
      // The payment lookup may have saved while the wizard was open: apply the result to the stored records.
      await serialPayment(async () => {
        const scanNow = await getScan(shown.id);
        const obsNow = await getObservation(obs.id);
        if (!scanNow || scanNow.key !== shown.key || !obsNow) {
          if (res.number) throw new Error(notAttached(res.number));
          return;
        }
        const base = result && result.hotScanIds === r.hotScanIds ? result : r;
        if (scanNow.infringement?.number && scanNow.infringement.number === res.number) {
          result = withSaved(base, scanNow, obsNow);
        } else {
          const out = applyInfringementResult({ scan: scanNow, observation: obsNow, handoff, result: res });
          await saveScan(out.scan, out.observation);
          result = withSaved(base, out.scan, out.observation);
        }
      });
    } catch (e) {
      void logAudit('infringement_error', { ...ids, handoffId, number: issuedNumber, stage, message: (e as Error).message });
      app.toast(`${stage === 'store' ? 'Infringement result not saved to this sighting' : 'Infringement not started'}: ${(e as Error).message}`, 'error');
    }
    phase = 'result';
    app.update();
  };

  /** The permit zone a list is checked as: a PZ list, or a timed kerb that is a PZ at this time. */
  const permitZoneOf = (l: PlateList | null | undefined): PermitZoneList | null =>
    l?.type === 'permit_zone' ? l : l?.type === 'timed' ? kerbPermitZone(l) : null;

  /**
   * 728 (owner 15/12/2026; hand-off contract 1.2): the permit-zone check had no permit counting here
   * and the officer checked the vehicle. No timing: the record is the scan itself.
   */
  const startPermitZoneInfringement = async () => {
    const start = host()?.startInfringement;
    const r = result;
    const offer = handoffOffer;
    const l = list;
    const zone = permitZoneOf(l);
    if (!start || !r?.saved || closedByDismissal(r) || offer?.code !== '728' || !l || !zone || (l.type !== 'permit_zone' && l.type !== 'timed') || phase !== 'result') {
      const missing = Object.entries({ host: !start, sighting: !r?.saved, offer: offer?.code !== '728', list: !zone, phase: phase !== 'result' }).filter(([, m]) => m).map(([k]) => k);
      void logAudit('infringement_error', { view: 'scan', plate: r?.saved?.plate, scanId: r?.saved?.id, stage: 'prepare', message: 'not ready', missing, phase });
      return;
    }
    const shown = r.saved;
    phase = 'saving';
    handoffOffer = null;
    app.update();
    const ids = { view: 'scan', plate: shown.plate, scanId: shown.id, listId: l.id };
    let handoffId: string | undefined;
    let issuedNumber: string | undefined;
    let stage: 'prepare' | 'wizard' | 'store' = 'prepare';
    try {
      const scan = await getScan(shown.id);
      if (!scan || scan.key !== shown.key || !openPermitSighting(scan))
        throw new Error('The sighting changed. Review it again.');
      // Permits held for the plate (none counting here), including any added at the vehicle since.
      const [allow, flags] = await Promise.all([getAllowLists(), getFlags()]);
      const held = findPermits(scan.plate, zone, [...allow, ...fieldPermitList(flags)], scan.meta.capturedAt);
      if (held.some((h) => h.validity === 'valid' && !h.notYetValid && h.scope === 'applies')) throw new Error('A valid permit for this zone is now held for this plate. Check the vehicle again.');
      const handoff = buildPermitZoneHandoff({
        handoffId: crypto.randomUUID(), list: l, zone: { councilCode: zone.councilCode, rpa: zone.rpa }, scan, permitsOnRecord: held.length, checkedAt: Date.now(),
        officerNumber: officerNumber(settings().officerNumber), device: navigator.userAgent,
        vehicle: handoffVehicle, plateSecondEntry: { plate: plateSecond, at: Date.now() },
      });
      if (disposed) return;
      handoffId = handoff.handoffId;
      // Before the wizard: a host that has not adopted contract 1.2 stops here, no number used.
      await assertHostAcceptsHandoff(host(), handoff);
      void logAudit('infringement_start', { ...ids, handoffId, offence: '728', basis: 'no_valid_permit', officerNumber: handoff.officerNumber, vehicle: handoffVehicle });
      stage = 'wizard';
      const startedAt = Date.now();
      const res = await start(handoff);
      void logAudit('infringement_result', { ...ids, handoffId, status: res.status, number: res.number, offenceCode: res.offenceCode, offenceOverridden: !!res.offenceCode && res.offenceCode !== '728', sync: res.sync, ms: Date.now() - startedAt });
      issuedNumber = res.number;
      stage = 'store';
      const scanNow = await getScan(shown.id);
      if (!scanNow || scanNow.key !== shown.key) {
        if (res.number) throw new Error(notAttached(res.number));
      } else {
        const base = result && result.hotScanIds === r.hotScanIds ? result : r;
        const out = scanNow.infringement?.number && scanNow.infringement.number === res.number ? scanNow : applyPermitZoneResult(scanNow, handoff, res);
        if (out !== scanNow) await saveScan(out);
        result = { ...base, saved: out };
      }
    } catch (e) {
      void logAudit('infringement_error', { ...ids, handoffId, number: issuedNumber, stage, message: (e as Error).message });
      app.toast(`${stage === 'store' ? 'Infringement result not saved to this sighting' : 'Infringement not started'}: ${(e as Error).message}`, 'error');
    }
    phase = 'result';
    app.update();
  };

  /* ───────────── Permit displayed in the vehicle (owner 15/12/2026) ───────────── */

  /** Add displayed permit, and 728 when the vehicle has none: on a permit-zone check with no permit counting here. */
  const unconfirmedActions = (r: ResultState): TemplateResult | typeof nothing => {
    // Field report 22/12/2026: a dismissed flag (visitor permit, physical RPA, DRTV, warning) offers nothing more here.
    if (!r.saved || r.saved.infringement?.status === 'issued' || r.dismissedReason) return nothing;
    const offer = currentOffer(r);
    const tag = r.decision.kind === 'permit_unconfirmed' ? r.decision.tag : undefined;
    return html`<div class="mt-3 grid gap-2">
      ${tag?.kind === 'emergency' ? html`<button type="button" class="btn-secondary w-full" data-testid="zone-tag-confirm" ?disabled=${phase === 'saving'} @click=${() => void dismissPermitZone('emergency_vehicle')}>${icon('check')} Emergency vehicle confirmed</button>` : nothing}
      <button type="button" class="btn-primary w-full" data-testid="field-permit-add" ?disabled=${phase === 'saving'} @click=${() => openPermitForm()}>${icon('camera')} Add displayed permit</button>
      ${openPermitSighting(r.saved)
        // Owner 27/12/2026: one tap, not only among the dismissal reasons.
        ? html`<button type="button" class="btn-secondary w-full" data-testid="visitor-permit" ?disabled=${phase === 'saving'} @click=${() => void dismissPermitZone('visitor_permit')}>${icon('check')} Visitor permit displayed</button>`
        : nothing}
      ${tag ? html`<button type="button" class="btn-secondary w-full" data-testid="zone-tag-remove" ?disabled=${phase === 'saving'} @click=${() => void removeZoneTag()}>${icon('x')} ${tag.kind === 'visitor' ? 'No visitor permit · remove tag' : 'Not an emergency vehicle · remove tag'}</button>` : nothing}
      ${offer ? issueButton(offer) : nothing}
      ${openPermitSighting(r.saved) && !r.dismissedReason
        // Field report 22/12/2026: visitor permit or physical RPA displayed, with or without a 728 to start here.
        ? html`<button type="button" class="btn-secondary w-full" data-testid="dismiss-permit-zone" ?disabled=${phase === 'saving'} @click=${() => { dismissOpen = true; app.update(); }}>${icon('x')} ${offer ? 'Dismiss offence alert' : 'Dismiss 728 flag'}</button>`
        : nothing}
    </div>`;
  };

  const closePermitForm = () => {
    if (permitForm?.photo) URL.revokeObjectURL(permitForm.photo.url);
    permitForm = null;
    permitFormDismiss = null;
  };

  /** `dismissAs`: "Physical RPA displayed (not yet digital)" from the dismiss sheet: an RPA's details are entered. */
  const openPermitForm = (dismissAs: 'rpa_displayed' | null = null) => {
    const r = result;
    const zone = permitZoneOf(list);
    if (!r?.saved || !zone) return;
    closePermitForm();
    const form = emptyFieldPermitForm(r.saved.plate, { councilCode: zone.councilCode, rpa: zone.rpa });
    permitForm = dismissAs ? { ...form, input: { ...form.input, types: ['RPA'] } } : form;
    permitFormDismiss = dismissAs;
    dismissOpen = false;
    void logDiag('field_permit_open', { plate: r.saved.plate, listId: list?.id ?? null, scanId: r.saved.id, ...(dismissAs ? { dismissAs } : {}) });
    app.update();
  };

  /** Field report 22/12/2026: the 728 flag dismissed for a displayed visitor permit, or a tagged emergency vehicle confirmed at the vehicle. No timer; the read is kept. */
  const dismissPermitZone = (reason: 'visitor_permit' | 'emergency_vehicle') =>
    saveDecision(async (r) => {
      if (!list || !r.saved || r.dismissedReason || r.decision.kind !== 'permit_unconfirmed') return r;
      const { tag } = r.decision;
      if (reason === 'emergency_vehicle' && tag?.kind !== 'emergency') return r;
      dismissOpen = false;
      const fresh = (await getScan(r.saved.id)) ?? r.saved;
      const saved = permitZoneDismissal({ scan: fresh, reason, at: Date.now(), officerNumber: officerNumber(settings().officerNumber) });
      await saveScan(saved);
      void logDiag('permit_zone_dismissed', { plate: saved.plate, reason, scanId: saved.id, listId: saved.listId });
      // The patrol camera does not alert for it again today.
      sessionPermitDisplayed.add(saved.listId, saved.plate, saved.meta.capturedAt);
      if (reason === 'emergency_vehicle') await putConfirmedFlag(confirmFlag(tag!, saved.meta.capturedAt));
      const visitor = reason === 'visitor_permit' ? await tagVisitor(saved, list) : undefined;
      return { ...r, saved, dismissedReason: reason, ...(visitor ? { visitor } : {}) };
    });

  /** The tag's permit or vehicle was not there: the tag goes, the 728 stands. */
  const removeZoneTag = () =>
    saveDecision(async (r, at) => {
      if (!list || (list.type !== 'timed' && list.type !== 'permit_zone') || r.decision.kind !== 'permit_unconfirmed' || !r.decision.tag || r.dismissedReason) return r;
      const { tag } = r.decision;
      if (!await deleteFlag(tag.key, 'not_confirmed', tag)) {
        const now = zoneTag(await getFlags(), tag.key, list.type === 'timed' ? kerbPermitZone(list) : list, at);
        if (now) app.toast('Tag changed · check again.', 'warn');
        return { ...r, decision: { kind: 'permit_unconfirmed', ...(now ? { tag: now } : {}) } };
      }
      void logDiag('zone_tag_removed', { plate: r.plate, kind: tag.kind, scanId: r.saved?.id ?? null });
      return { ...r, decision: { kind: 'permit_unconfirmed' } };
    });

  /** Optional, after "Visitor permit displayed": the tag then lasts as long as that permit. */
  const saveVisitorDetails = async () => {
    const f = visitorForm;
    const r = result;
    if (!f || !r?.saved || !r.visitor || !list) return;
    const err = visitorPermitError(f, localDateString(Date.now()));
    if (err) { visitorForm = { ...f, error: err }; app.update(); return; }
    const number = f.number.trim().toUpperCase();
    await saveDecision(async (cur) => {
      if (!cur.saved || !cur.visitor) return cur;
      const visitor = await tagVisitor(cur.saved, list!, { expires: f.expires, ...(number ? { number } : {}) });
      visitorForm = null;
      return visitor ? { ...cur, visitor } : cur;
    });
  };

  const visitorDetails = (r: ResultState): TemplateResult | typeof nothing => {
    if (!r.visitor) return nothing;
    const f = visitorForm?.scanId === r.saved?.id ? visitorForm : null;
    if (!f) {
      const until = r.visitor.permit?.expires;
      return html`<button type="button" class="btn-secondary w-full" data-testid="visitor-details" ?disabled=${phase === 'saving'}
        @click=${() => { visitorForm = { scanId: r.saved!.id, number: r.visitor!.permit?.number ?? '', expires: until ?? '', error: '' }; app.update(); }}>
        ${icon('clock')} ${until ? `Permit expires ${formatIsoDate(until)}` : 'Add permit expiry'}</button>`;
    }
    const set = (k: 'number' | 'expires') => (e: Event) => { if (visitorForm) visitorForm = { ...visitorForm, [k]: (e.target as HTMLInputElement).value }; };
    return html`<section class="card grid gap-3" data-testid="visitor-form">
      <label class="block text-sm font-semibold">Expiry date<input type="date" class="field font-plate" data-testid="visitor-expires" .value=${f.expires} @input=${set('expires')} /></label>
      <label class="block text-sm font-semibold">Permit number (optional)<input type="text" class="field font-plate" data-testid="visitor-number" maxlength="40" autocapitalize="characters" autocomplete="off" .value=${f.number} @input=${set('number')} /></label>
      ${f.error ? html`<p class="text-sm font-semibold text-alert-strong" role="alert">${f.error}</p>` : nothing}
      <button type="button" class="btn-primary w-full" data-testid="visitor-save" ?disabled=${phase === 'saving'} @click=${() => void saveVisitorDetails()}>Save</button>
    </section>`;
  };

  let ocrUnsub: (() => void) | null = null;
  /** The photographed permit, read on the device; the officer checks what it fills in. */
  const readPermitPhoto = async (file: File) => {
    const f = permitForm;
    if (!f || f.reading) return;
    if (f.photo) URL.revokeObjectURL(f.photo.url);
    permitForm = { ...f, photo: { file, url: URL.createObjectURL(file) }, reading: true, status: undefined, error: '' };
    app.update();
    ocrUnsub?.();
    ocrUnsub = onOcrStatus((st) => {
      if (permitForm?.reading) { permitForm = { ...permitForm, status: st.progress < 1 ? `${st.status} ${Math.round(st.progress * 100)}%` : 'Reading the permit…' }; app.update(); }
    });
    const startedAt = Date.now();
    try {
      const canvas = resizeCanvas(await fileToCanvas(file), 2400);
      const r = await recogniseText(canvas);
      const read = readPermitText(r.text, permitForm?.input.plate ?? '');
      if (permitForm) permitForm = applyPermitRead(permitForm, read);
      void logDiag('field_permit_read', { plate: permitForm?.input.plate ?? '', ms: Date.now() - startedAt, chars: r.text.length, confidence: r.confidence,
        found: ['permitNo', 'area', 'validFrom', 'validTo'].filter((k) => !!read[k as keyof typeof read]), plateOnPermit: read.plate });
      if (!r.text.trim()) app.toast('No text found on the photo. Retake it closer, or fill in the form.', 'warn');
    } catch (e) {
      app.toast(`The permit could not be read: ${(e as Error).message}. Fill in the form.`, 'warn');
    } finally {
      ocrUnsub?.();
      ocrUnsub = null;
      if (permitForm) permitForm = { ...permitForm, reading: false, status: undefined };
      app.update();
    }
  };

  /** What the permit as entered means here, before it is saved. */
  const permitPreview = (f: FieldPermitForm): FieldPermitPreview => {
    const zone = permitZoneOf(list);
    const r = result;
    if (!zone || !r?.saved) return { kind: 'incomplete', why: 'This kerb is not a permit zone now.' };
    const at = r.saved.meta.capturedAt;
    const err = fieldPermitError(f.input, localDateString(Date.now()));
    if (err) return { kind: 'incomplete', why: err };
    const flag = fieldPermitFlag(f.input, Date.now(), r.saved.id);
    const hit = findPermits(r.saved.plate, zone, fieldPermitList([flag]), at)[0];
    if (hit && hit.validity === 'valid' && !hit.notYetValid && hit.scope === 'applies') return { kind: 'applies' };
    const why = !hit ? 'This permit does not cover this zone.'
      : hit.notYetValid ? 'This permit has not started yet: the vehicle stays unconfirmed here.'
        : hit.scope === 'other_area' ? `This permit is for another ${zone.rpa ? `area than ${zone.rpa}` : 'zone'} or council: the vehicle stays unconfirmed here.`
          : 'This permit does not cover this zone: the vehicle stays unconfirmed here.';
    return { kind: 'not_here', why };
  };

  /** Save the permit (kept, sent to CommandMAPS) and decide the scan again with it held. */
  const saveFieldPermit = async () => {
    const f = permitForm;
    const r = result;
    const zone = permitZoneOf(list);
    if (!f || f.saving || f.reading || !r?.saved || !zone) return;
    const today = localDateString(Date.now());
    const err = fieldPermitError(f.input, today);
    if (err) { permitForm = { ...f, error: err }; app.update(); return; }
    if (f.read?.plate === 'other') {
      permitForm = { ...f, error: `The permit shows ${f.read.otherPlates.join(', ')}, not ${f.input.plate}. A permit for another vehicle cannot be added to this one.` };
      app.update();
      return;
    }
    const plate = f.input.plate;
    const existingTag = await getFlag(plateKey(plate));
    const blocked = fieldPermitBlockedBy(existingTag);
    if (blocked) {
      permitForm = { ...f, error: `${plate} is tagged as ${FLAG_LABEL[blocked].toLowerCase()}. That tag is changed in CommandMAPS; this permit cannot be added on the handset.` };
      app.update();
      return;
    }
    permitForm = { ...f, saving: true, error: '' };
    app.update();
    const dismissAs = permitFormDismiss;
    try {
      const at = Date.now();
      const photo = f.photo ? await addEvidencePhoto(f.photo.file, 'other', 'camera', at) : undefined;
      // The plate's zone status checked again with the permit held (src/lib/permitZoneCheck.ts).
      const { added: flag, hit, scan: saved } = await savePermitOnScan(r.saved, (fresh, tag) => permitToSave(tag, today, {
        scan: fresh, zone, input: f.input, at, today, officerNumber: officerNumber(settings().officerNumber),
        ...(dismissAs ? { dismissAs } : {}),
        extra: { ...(photo ? { photo } : {}), read: { filled: [...f.filled], changed: [...f.changed] }, plateOnPermit: f.read?.plate ?? 'not_read' },
      }));
      const fieldPermit = saved.fieldPermit!;
      void logDiag('field_permit_saved', { plate, listId: list?.id ?? null, scanId: saved.id, permitNo: fieldPermit.permitNo, types: flag.permit?.types ?? [], appliesHere: !!hit,
        filled: fieldPermit.read.filled, changed: fieldPermit.read.changed, plateOnPermit: fieldPermit.plateOnPermit, photo: !!photo, ...(dismissAs ? { dismissAs } : {}) });
      result = hit && dismissAs
        ? { ...r, saved, dismissedReason: dismissAs }
        : { ...r, saved, ...(hit && saved.outcome === 'permit_valid' ? { decision: { kind: 'timed_exempt', hit } } : {}) };
      closePermitForm();
      app.toast(hit
        ? (dismissAs ? '728 flag dismissed · physical RPA recorded.' : 'Permit added · recorded as valid here.')
        : 'Permit added. It does not cover this zone: the vehicle stays unconfirmed.', hit ? 'success' : 'warn');
      feedback(hit ? 'ok' : 'warn', settings());
    } catch (e) {
      if (permitForm) permitForm = { ...permitForm, error: `Not saved: ${(e as Error).message}` };
    } finally {
      if (permitForm) permitForm = { ...permitForm, saving: false };
      app.update();
    }
  };

  const fieldPermitSheetView = (f: FieldPermitForm) => fieldPermitSheet({
    form: f,
    ...(permitFormDismiss ? { heading: { pill: 'Physical RPA displayed', title: 'Enter the RPA' } } : {}),
    preview: permitPreview(f),
    onPhoto: (file) => void readPermitPhoto(file),
    onEdit: (patch) => { if (permitForm) { permitForm = editFieldPermit(permitForm, patch); app.update(); } },
    onSave: () => void saveFieldPermit(),
    onCancel: () => { closePermitForm(); app.update(); },
  });

  const handoffSheet = (offer: OffenceOffer) => infringementHandoffSheet({
    first: result?.saved?.plate ?? '', offer, handoffVehicle, plateSecond, fromScan: handoffFromScan,
    onVehicle: (patch) => {
      handoffVehicle = { ...handoffVehicle, ...patch };
      handoffFromScan = handoffFromScan.filter((key) => !(key in patch));
      app.update();
    },
    onPlate: (plate) => { plateSecond = plate; app.update(); },
    onStart: () => void startInfringement(),
    onCancel: () => {
      void logAudit('infringement_declined', { view: 'scan', plate: result?.saved?.plate, scanId: result?.saved?.id, offence: offer.code });
      handoffOffer = null;
      app.update();
    },
  });

  /** 31f: issued — persistent, purple; timing closed as issued. */
  const issuedCard = (rec: NonNullable<ScanRecord['infringement']>): TemplateResult => html`<section class="rounded-md border-2 border-issued bg-issued-bg p-4" data-testid="pin-issued">
    <span class="inline-flex items-center gap-1 rounded-full border border-issued-border bg-surface px-2.5 py-0.5 text-xs font-semibold tracking-[0.04em] text-issued-strong uppercase">${icon('check', 'h-3.5 w-3.5', 2.5)}${rec.status === 'issued' ? 'PIN issued' : 'Infringement cancelled'}</span>
    <p class="mt-2 font-plate text-lg font-bold text-neutral-900">${formatInfringementNumber(rec.number)}</p>
    <p class="mt-1 text-sm text-neutral-800">${rec.offenceCode} · ${rec.issuedAt ? html`issued <span class="font-plate">${formatStamp(rec.issuedAt)}</span> · ` : nothing}officer <span class="font-plate">${rec.officerNumber || '—'}</span>${rec.sync === 'pending' ? ' · sync queued' : ''}</p>
    ${rec.status === 'issued' ? html`<p class="mt-1 text-sm text-neutral-700">Timing closed as issued.</p>` : nothing}
  </section>`;

  /** Paid parking numbers to check before enforcing; promoted to amber on an overstay (WF-S27 27c.4). */


  const resultPanel = (): TemplateResult => {
    const r = result!;
    return html`${header({ title: 'Result', subtitle: list?.name, back: mustAcknowledge(r) ? undefined : () => leave(), actions: html`<span class="pr-2">${plateBadge(r.plate, 'md')}</span>` })}
      <div class="mx-auto max-w-xl px-4 pt-4 pb-32">
      <div class="grid gap-4">
        ${r.hotHits.length ? hotAlert(r.hotHits) : nothing}
        ${r.hotHits.some((h) => h.strength === 'exact') ? hotAckPanel(r) : nothing}
        ${r.dismissedReason ? dismissedBanner(r.dismissedReason) : nothing}
        ${visitorDetails(r)}
        ${warningsNote(r)}
        ${elsewhereBanner(r)}
        ${decisionPanel(r)}
        ${linkedNote(r)}
        ${r.saved?.infringement ? issuedCard(r.saved.infringement) : nothing}
        ${r.saved?.infringement?.status === 'issued' || closedByDismissal(r) ? nothing : paymentSection(r)}
        ${r.saved
          ? html`<p class="text-center text-xs text-neutral-600">Saved · SHA-256 <span class="font-plate">${r.saved.sha256.slice(0, 16)}…</span> · <a class="link" href="#/record/${r.saved.id}">view record</a></p>`
          : nothing}
      </div>
      <div class="fixed inset-x-0 bottom-0 z-30 border-t border-neutral-200 bg-surface px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-lg">
        ${advance && !manualOpen && advance.scanId === r.saved?.id
          ? html`<div class="mx-auto grid w-full max-w-xl grid-cols-[1fr_auto] gap-3">
              <button type="button" class="btn-primary flex py-4 text-md" data-testid="next-scan" @click=${nextScan}>
                ${typedNext() ? html`${icon('keyboard', 'h-6 w-6', 1.75)} <span data-testid="advance-countdown">Next entry now</span>` : html`${icon('camera', 'h-6 w-6', 1.75)} <span data-testid="advance-countdown">Next plate now</span>`}
              </button>
              <button type="button" class="btn-secondary py-4" data-testid="advance-stay" @click=${stayOnResult}>Stay</button>
            </div>
            <div class="advance-bar mx-auto mt-2 h-1 w-full max-w-xl overflow-hidden rounded bg-neutral-200" aria-hidden="true"><div class="advance-fill h-full bg-primary"></div></div>
            <p class="sr-only" role="status">Moving to the next ${typedNext() ? 'manual entry' : 'plate'} in ${Math.round(ADVANCE_MS / 1000)} seconds</p>`
          : html`<button type="button" class="btn-primary mx-auto flex w-full max-w-xl py-4 text-md" data-testid="next-scan" ?disabled=${phase === 'saving' || openDecision(r)} @click=${nextScan}>
              ${typedNext() ? html`${icon('keyboard', 'h-6 w-6', 1.75)} Next manual entry` : html`${icon('camera', 'h-6 w-6', 1.75)} ${fromPatrol && reviewing && queue.length ? 'Next plate' : reviewOnly ? 'Done' : 'Next scan'}`}
            </button>`}
      </div>
      ${r.decision.kind === 'timed_flag_check' ? flagSheet(r.decision) : nothing}
      ${r.decision.kind === 'timed_permit' || r.decision.kind === 'zone_permits' ? permitSheet(r.decision) : nothing}
      ${dismissOpen ? dismissSheet(r) : nothing}
      ${redSignSheet(r)}
      ${permitForm ? fieldPermitSheetView(permitForm) : nothing}
      ${handoffOffer ? handoffSheet(handoffOffer) : nothing}
      ${positionAsk ? positionSheet(positionAsk) : nothing}
    </div>`;
  };

  /** A decision the officer must make before moving on (WF-S28 28b.6, 28g.4). */
  const openDecision = (r: ResultState): boolean =>
    r.decision.kind === 'timed_possible' || r.decision.kind === 'timed_permit' || r.decision.kind === 'zone_permits' || r.decision.kind === 'timed_flag_check' ||
    timingHeld(r) || mustAcknowledge(r) || redSignOpen(r) !== null;

  /**
   * Paid space at this scan: there are numbers to check, or the sign in force is payment only. Its
   * number may not be known, but a dashboard ticket can still be checked by hand.
   */
  const isPaidSpace = (): boolean => !pending?.meta.restriction?.redSign && (!!pending?.meta.restriction?.paymentOnly || paymentLines(pending?.meta.payment).length > 0);

  /** Where the vehicle was scanned, for matching the provider's payments (OQ30-11). */
  const lookupPlace = (): LookupPlace => ({
    payment: pending?.meta.payment,
    segmentId: pending?.meta.timingLocation?.segmentId,
    side: pending?.meta.timingLocation?.side ?? pending?.meta.segment?.side,
  });

  /** A scan that needs the automatic payment lookup (WF-S30 rev B): every timed scan in a paid space. */
  const needsLookup = (r: ResultState): boolean => {
    const scan = r.saved;
    return !!scan && lookupFor !== scan.id && !scan.paymentLookup && !scan.infringement && paymentRefs(scan.meta.payment).length > 0;
  };

  /** The timing after this scan's payment result (`timingPaymentAfter`). */
  const timingAfter = async (scan: ScanRecord): Promise<Observation | undefined> => {
    const obs = scan.observationId ? await getObservation(scan.observationId) : undefined;
    if (!obs) return undefined;
    // Rebuilt from every scan of the timing with this scan's new result (review: never keep a rejected one).
    const scans = (await getScansForObservation(obs.id)).filter((x) => x.id !== scan.id);
    return { ...obs, payment: timingPaymentFromScans([...scans, scan], obs.firstScanId) };
  };

  /** The result with this scan's updated record and timing. */
  const withSaved = (r: ResultState, scan: ScanRecord, obs: Observation | undefined): ResultState => ({
    ...r,
    saved: scan,
    ...(r.comparison ? { comparison: { ...r.comparison, current: scan, ...(obs ? { observation: obs } : {}) } } : obs ? { observation: obs } : {}),
  });

  const applyPaymentUpdate = (scan: ScanRecord, obs: Observation | undefined): boolean => {
    if (!result) return false;
    if (result.saved?.id === scan.id) result = withSaved(result, scan, obs);
    else if (obs && offerTiming(result)?.id === obs.id) {
      result = result.comparison ? { ...result, comparison: { ...result.comparison, observation: obs } } : { ...result, observation: obs };
    } else return false;
    if (handoffOffer && (result.saved?.paymentConflict || !sameOffer(currentOffer(), handoffOffer))) handoffOffer = null;
    return true;
  };

  /** Save a payment change on this scan and its timing; the result follows if it is still shown. */
  const savePayment = (scanId: string, key: string, patch: (s: ScanRecord) => Partial<ScanRecord>): Promise<boolean> => serialPayment(async () => {
    const cur = await getScan(scanId);
    // The plate was corrected meanwhile (record → Save and recheck): this result is for another plate.
    if (!cur || cur.key !== key) return false;
    const next: ScanRecord = { ...cur, ...patch(cur) };
    const obs = await timingAfter(next);
    await saveScan(next, obs);
    applyPaymentUpdate(next, obs);
    return true;
  });

  /**
   * 30a / 30b / 30c / 30d / 30e / 30i: look payment up automatically for this scan. Non-blocking:
   * the result is on screen and Next scan stays enabled while it runs. No authoritative answer =
   * PAYMENT API OFFLINE (cause recorded, never shown); no 702 until a result exists.
   */
  const autoLookup = async () => {
    const r = result;
    if (!r || !pending || !needsLookup(r)) return;
    const scanId = r.saved!.id;
    const key = r.saved!.key;
    const at = pending.meta.capturedAt;
    const place = lookupPlace();
    lookupFor = scanId;
    app.update();
    let lookup: NonNullable<ScanRecord['paymentLookup']>;
    if (!backendConfigured()) lookup = { state: 'unchecked', reason: 'not_configured', at: Date.now() };
    else {
      try {
        lookup = classifySessions(await paymentSessions(r.saved!.plate, at), at, place, Date.now());
      } catch {
        lookup = { state: 'unchecked', reason: uncheckedReason({ configured: true, online: navigator.onLine }), at: Date.now() };
      }
    }
    try {
      await savePayment(scanId, key, (s) => withLookup(s, lookup, place, officerNumber(settings().officerNumber)));
      if (result?.saved?.id === scanId && lookup.state !== 'unchecked' && result.decision.kind === 'timed_new') {
        const o = result.observation;
        feedback(o && offenceFor(o, at) ? 'warn' : 'ok', settings());
      }
    } catch (e) {
      app.toast(`Payment result not saved: ${(e as Error).message}`, 'error');
    }
    if (lookupFor === scanId) lookupFor = null;
    app.update();
  };

  /** Save the manual check and queue a disagreement for officer approval. */
  const savePaymentCheck = async () => {
    if (!result?.saved || !pending || phase === 'saving') return;
    const scanAt = pending.meta.capturedAt;
    const built = buildManualCheck(payForm, scanAt, officerNumber(settings().officerNumber));
    if ('error' in built) return void ((payForm = { ...payForm, error: built.error }), app.update());
    const check = built;
    phase = 'saving';
    app.update();
    try {
      const place = lookupPlace();
      if (!(await savePayment(result.saved.id, result.saved.key, (s) => withManual(s, check, place)))) throw new Error('the plate on this record was changed; open the record to check payment.');
      manualOpen = false;
      payForm = emptyPayForm();
      const o = result ? offerTiming(result) : undefined;
      feedback(result?.saved?.paymentConflict ? 'warn' : o && offenceFor(o, scanAt) ? 'warn' : 'ok', settings());
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    }
    phase = 'result';
    app.update();
  };

  /** 30j.4: the officer approves one result; the other stays on the record. */
  const approvePayment = async (method: 'lookup' | 'manual') => {
    if (!result?.saved || !pending || phase === 'saving') return;
    phase = 'saving';
    app.update();
    try {
      if (!(await savePayment(result.saved.id, result.saved.key, (s) => approve(s, method, officerNumber(settings().officerNumber), Date.now())))) throw new Error('the plate on this record was changed; approve on the record instead.');
    } catch (e) {
      app.toast(`Save failed: ${(e as Error).message}`, 'error');
    }
    phase = 'result';
    app.update();
  };

  /** 30e.4: the driver topped up — the officer enters the new paid to; earlier values kept as history. */
  const saveTopUp = async () => {
    const obs = result?.comparison?.observation;
    const scan = result?.saved;
    if (!result || !obs || !scan || !pending || obs.payment?.status !== 'paid') return;
    const scanAt = pending.meta.capturedAt;
    const t = topUpPaidTo({ scanAt, paidTo: topUp.paidTo, currentPaidTo: obs.payment.paidTo, endsTomorrow: topUp.endsTomorrow });
    if ('error' in t) return void ((topUp = { ...topUp, error: t.error }), app.update());
    const { paidTo } = t;
    const by = officerNumber(settings().officerNumber);
    try {
      // Saved as this scan's payment result (the timing is rebuilt from the scans), the earlier value kept as history.
      const saved = await savePayment(scan.id, scan.key, (cur) => {
        const prev = cur.payment;
        const base = prev ?? { status: 'paid' as const, method: 'manual' as const, ...primarySource(pending?.meta.payment), checkedAt: Date.now(), checkedBy: by };
        const earlier = prev?.paidTo ?? obs.payment?.paidTo;
        return {
          payment: { ...base, status: 'paid', method: 'manual', paidTo, checkedAt: Date.now(), checkedBy: by, history: [...(prev?.history ?? []), ...(earlier !== undefined ? [{ paidTo: earlier, checkedAt: prev?.checkedAt ?? Date.now(), checkedBy: prev?.checkedBy ?? by }] : [])] },
          ...(prev && prev.method === 'lookup' ? { paymentAlt: prev } : {}),
          paymentConflict: false,
        };
      });
      if (!saved) throw new Error('the plate on this record was changed.');
      topUp = { open: false, paidTo: '', endsTomorrow: false, error: '' };
    } catch (e) {
      topUp = { ...topUp, error: `Save failed: ${(e as Error).message}` };
    }
    app.update();
  };

  /** A hot-list match not yet acknowledged (WF-S29 29a.5). */
  const mustAcknowledge = (r: ResultState): boolean => r.hotHits.some((h) => h.strength === 'exact') && !r.hotAcks?.length;

  /** "Edit plate" from a look-alike decision: back to the confirm screen with the plate field focused. */
  const editFromResult = () => {
    result = null;
    lookalikes = [];
    phase = 'confirm';
    editing = true;
    app.update();
    requestAnimationFrame(() => plateInputRef.value?.focus());
  };

  /** "⇄ Linked look-alike" note on a result reached through "Same vehicle" (28d.3). */
  const linkedNote = (r: ResultState): TemplateResult | typeof nothing => {
    const link = sameVehicleLink(r.saved?.lookalikes);
    if (!link) return nothing;
    return html`<section class="rounded-md border-2 border-dashed border-neutral-400 bg-surface p-3 text-sm" data-testid="lookalike-link">
      <p class="flex items-center gap-2 font-semibold text-neutral-900">${icon('link', 'h-4 w-4')} Linked look-alike</p>
      <p class="mt-1 text-neutral-800"><span class="font-plate">${link.readAs}</span> read as <span class="font-plate">${link.candidatePlate}</span> · Same vehicle chosen <span class="font-plate">${formatClock(link.decidedAt)}</span> · plate kept as read</p>
    </section>`;
  };

  const dismissedBanner = (reason: DismissReason) => {
    const flag = DISMISS_REASONS.find((x) => x.reason === reason)?.flag;
    return banner(
      'active',
      `${reason === 'allowed_to_stop' ? 'Dismissed' : 'Offence alert dismissed'} · ${DISMISS_LABEL[reason]}`,
      [reason === 'disability_permit' && result?.comparison ? `Allowance doubled to ${formatMinutes(result.comparison.observation.limitMinutes)} · ends ${formatClock(result.comparison.observation.allowanceEndsAt)} · no payment required` : '', flag ? 'Plate tagged from tomorrow' : '', reason === 'visitor_permit' && result?.visitor ? 'Plate tagged for this area' : '',
        reason === 'warning' && result?.saved?.warning ? `${result.saved.warning.offenceCode} warning recorded · officer ${result.saved.warning.officerNumber} · saved to the vehicle's history` : '',
        reason === 'driver_returned' && result?.saved?.alertDismissal?.offenceCode ? `${result.saved.alertDismissal.offenceCode} not issued · timing closed` : ''].filter(Boolean).join(' · ') || undefined,
      'alert-dismissed',
    );
  };

  /**
   * Permit pop-up (owner direction 23/11/2026): valid or expired only, with the same details either
   * way for the officer to check visually — green for valid and amber for expired.
   */
  const permitSheet = (d: Extract<Decision, { kind: 'timed_permit' | 'zone_permits' }>) => {
    // A permit zone list, or a timed kerb that is a permit zone at this time.
    const zone = list?.type === 'permit_zone' || d.kind === 'zone_permits' ? list : null;
    const anyApplies = d.hits.some((h) => h.validity === 'valid' && (h.scope === 'applies' || h.scope === 'payment_only')) || (!!zone && d.hits.some((h) => !!canConfirmPermit(h)));
    return decisionSheet({
      testid: 'permit-sheet',
      pill: statusPill('verify', d.hits.length === 1 ? 'Permit on record' : `${d.hits.length} permits on record`),
      title: 'Verify permit',
      body: html`${d.kind === 'zone_permits' && d.tag ? html`<p class="mb-3 font-semibold" data-testid="permit-zone-tag">${zoneTagText(d.tag)}</p>` : nothing}<ul class="grid gap-3">
          ${d.hits.map((h) => {
            const e = h.entry;
            const valid = h.validity === 'valid';
            const unverified = h.validity === 'unverified';
            const addr = zone ? null : rpAddressMatch(h);
            const where = [e.address?.streetNumber, e.address?.street].filter(Boolean).join(' ') || 'the registered address';
            return html`<li class="rounded-md bg-surface p-3 ${valid ? 'permit-valid' : unverified ? 'border border-neutral-300' : 'permit-expired'}" data-testid="permit-hit" data-validity=${h.validity} data-scope=${h.scope}>
              <div class="flex flex-wrap items-center gap-2">
                ${plateBadge(e.plate, 'sm')}
                <span class="text-sm font-bold tracking-[0.06em] uppercase ${valid ? 'permit-status-valid' : unverified ? '' : 'permit-status-expired'}" data-testid="permit-validity">${valid ? 'Valid' : unverified ? 'Validity unverified' : 'Expired'}</span>
              </div>
              <p class="mt-1 text-sm font-semibold text-neutral-900" data-testid="permit-scope">${zone && h.scope !== 'applies' ? 'Area unconfirmed' : PERMIT_SCOPE_TEXT[h.scope]}</p>
              <dl class="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm [&>dd]:wrap-anywhere">
                ${e.permitNo ? html`<dt class="text-neutral-600">Permit</dt><dd class="font-plate">${e.permitNo}</dd>` : nothing}
                ${permitTypesOf(e).length ? html`<dt class="text-neutral-600">Type</dt><dd>${permitTypesOf(e).map((t) => `${t} · ${PERMIT_TYPE_LABEL[t]}`).join(' + ')}</dd>` : nothing}
                ${e.rpa ? html`<dt class="text-neutral-600">Area</dt><dd class="font-plate">${e.council ? areaId(e.council, parseArea(e.rpa).area) : `RPA ${e.rpa}`}${list?.type === 'timed' && list.rpa ? html` <span class="font-sans text-neutral-600">(here: ${list.rpa})</span>` : nothing}</dd>` : nothing}
                ${e.address ? html`<dt class="text-neutral-600">Address</dt><dd>${[e.address.streetNumber, e.address.street].filter(Boolean).join(' ')}</dd>` : e.streets?.length ? html`<dt class="text-neutral-600">Streets</dt><dd>${e.streets.join(', ')}</dd>` : nothing}
                <dt class="text-neutral-600">Valid</dt><dd><span class="font-plate">${e.validFrom ? formatIsoDate(e.validFrom) : 'any time'}</span> to <span class="font-plate">${e.validTo ? formatIsoDate(e.validTo) : 'no end date'}</span>${h.notYetValid ? ' (not started)' : h.inGrace ? ` (ended · grace to ${formatIsoDate(graceEnd(e.validTo!))})` : ''}</dd>
                <dt class="text-neutral-600">Vehicle</dt><dd class="font-semibold">${describeVehicle(e) || '—'}</dd>
                ${e.council ? html`<dt class="text-neutral-600">Council</dt><dd class="font-plate">${e.council.code}</dd>` : nothing}
                ${e.label ? html`<dt class="text-neutral-600">Holder</dt><dd>${e.label}</dd>` : nothing}
                <dt class="text-neutral-600">List</dt><dd>${h.list.name}${h.linked ? ' · linked to this segment' : ''}</dd>
              </dl>
              ${addr?.status === 'at_address'
                ? html`<p class="mt-2 rounded-md border border-active-border bg-active-bg p-2 text-sm font-semibold text-active-strong" data-testid="permit-address" data-match="at_address">${icon('check', 'inline h-4 w-4')} ${addr.source ? 'GPS matches the registered street number' : 'At the registered address'} · ${addr.distanceM} m (GPS ±${addr.accuracyM} m)</p>`
                : addr
                  ? html`<p class="mt-2 rounded-md border border-alert-border bg-alert-bg p-2 text-sm font-semibold text-alert-strong" data-testid="permit-address" data-match="confirm" data-reason=${addr.reason}>${icon('alert', 'inline h-4 w-4')} Valid permit — confirm the vehicle is outside ${where}: ${ADDRESS_MATCH_REASON[addr.reason]}${addr.distanceM !== undefined ? ` (${addr.distanceM} m, GPS ±${addr.accuracyM} m)` : ''}</p>`
                  : nothing}
              ${valid && !zone && h.scope === 'applies' && h.foreshore
                ? html`<button type="button" class="btn-secondary mt-3 w-full" data-testid="permit-foreshore-away" @click=${() => void acceptForeshore(h)}>${icon('check')} Away from address · foreshore payment exemption</button>`
                : nothing}
              ${valid && h.scope === 'payment_only'
                ? html`<button type="button" class="btn-primary mt-3 w-full" data-testid="permit-foreshore" @click=${() => void acceptForeshore(h)}>${icon('check')} Confirm payment exemption</button>`
                : valid && (!zone || h.scope === 'applies')
                  ? html`<button type="button" class=${`${h.scope === 'applies' ? 'btn-primary' : 'btn-secondary'} mt-3 w-full`} data-testid="permit-exempt" @click=${() => void (zone ? finishZoneCheck(h) : acceptPermit(h))}>${icon('check')} ${zone ? 'Exempt here' : addr?.status === 'at_address' ? 'Dismiss · at registered address' : addr ? 'Seen outside address · dismiss' : 'Dismiss · valid permit holder'}</button>`
                  : zone && canConfirmPermit(h)
                    ? html`<button type="button" class="btn-primary mt-3 w-full" data-testid="permit-confirm" @click=${() => void confirmPermitHere(h)}>${icon('check')} Permit valid here</button>
                      <p class="mt-1 text-sm text-neutral-700">${canConfirmPermit(h) === 'border' ? 'Border permit: valid only on the border street, both sides, and the segments joining it.' : 'Check the dates and area first.'} Saved as confirmed by you.</p>`
                    : nothing}
            </li>`;
          })}
        </ul>`,
      actions: html`${zone ? html`<button type="button" class="btn-secondary" data-testid="permit-visitor" @click=${() => void visitorPermitOnSheet()}>${icon('check')} Visitor permit displayed</button>` : nothing}<button type="button" class=${anyApplies ? 'btn-secondary' : 'btn-primary'} data-testid="permit-continue" @click=${() => void (zone ? finishZoneCheck() : declinePermit())}>${zone ? 'Record unconfirmed' : 'Proceed · not exempt here'}</button>`,
    });
  };

  /** The restriction a known-vehicle check is about (for the PX2 disability-space note). */
  const flagRestriction = (d: Extract<Decision, { kind: 'timed_flag_check' }>): { code: string; description: string } | null => {
    const t = d.then.kind === 'timed_permit' ? d.then.then : d.then;
    if (t.kind === 'timed_new' || t.kind === 'timed_possible') return { code: t.instance.restriction.code, description: t.instance.restriction.description ?? '' };
    if (t.kind === 'timed_resighting') {
      const description = list?.type === 'timed' ? (list.restrictions.find((x) => x.id === t.observation.restrictionId)?.description ?? '') : '';
      return { code: t.observation.restrictionCode, description };
    }
    return null;
  };

  /** Known vehicle (tagged after a disability / emergency dismissal, or on the permit list) scanned on a new day. */
  const flagSheet = (d: Extract<Decision, { kind: 'timed_flag_check' }>) => {
    const p = d.flag.permit;
    const r0 = flagRestriction(d);
    const px2NoAccess = d.flag.kind === 'px2' && !!r0 && isDisabilityOnlyRestriction(r0.code, r0.description);
    return decisionSheet({
      testid: 'flag-sheet',
      pill: statusPill('verify', FLAG_LABEL[d.flag.kind]),
      title: FLAG_MESSAGE[d.flag.kind],
      body: html`<p>${d.flag.source === 'manual' ? 'On the permit list since' : 'Tagged'} ${formatIsoDate(localDateString(d.flag.createdAt))} · ${FLAG_LABEL[d.flag.kind]}</p>
        ${p ? html`<p class="mt-1 text-sm" data-testid="flag-permit">${[p.state, p.number ? html`<span class="font-plate">${p.number}</span>` : '', p.expires ? `expires ${formatIsoDate(p.expires)}` : ''].filter(Boolean).map((x, i) => html`${i ? ' · ' : ''}${x}`)}</p>` : nothing}
        ${px2NoAccess ? html`<p class="mt-2 text-alert-strong" data-testid="flag-px2-disability">${PX2_DISABILITY_SPACE_TEXT}</p>` : nothing}`,
      actions: html`<button type="button" class="btn-primary flex-col gap-0" data-testid="flag-confirm" @click=${() => void confirmKnownVehicle()}>
          <span class="flex items-center gap-2">${icon('check')} Confirmed</span>
          <span class="text-sm font-normal text-white/80">${px2NoAccess ? 'PX2 permit displayed · signed time applies' : FLAG_CONFIRM_HINT[d.flag.kind]} · tag kept</span>
        </button>
        <button type="button" class="btn-secondary flex-col gap-0" data-testid="flag-dismiss" @click=${() => void dismissKnownVehicle()}>
          <span>Dismiss</span>
          <span class="text-sm font-normal text-neutral-600">Not confirmed at vehicle check · tag removed · timer applied</span>
        </button>`,
    });
  };

  /** "Dismiss offence alert": the reasons an officer can dismiss an overstay after checking the vehicle. */
  const dismissSheet = (r: ResultState) => {
    const d = r.decision;
    const held = d.kind === 'timed_proceed' ? d.then.instance.restriction : null;
    const obs = r.comparison?.observation ?? (d.kind === 'timed_resighting' ? d.observation : d.kind === 'timed_new' ? r.observation : undefined);
    const code = held?.code ?? obs?.restrictionCode ?? '';
    const description = held?.description ?? (list?.type === 'timed' ? (list.restrictions.find((x) => x.id === obs?.restrictionId)?.description ?? '') : '');
    // A disability permit or a displayed resident permit never exempts in a statutory restriction.
    const redSign = !!obs?.redSign;
    const statutory = redSign || isStatutoryRestriction(code) || isStatutoryRestriction(description);
    // Ticket displayed only where payment is required.
    const overstay = d.kind === 'timed_resighting' && d.overstay;
    const offer = currentOffer(r);
    const permitZone = d.kind === 'permit_unconfirmed';
    const reasons = dismissReasonsFor({ paid: isPaidSpace(), overstay, statutory, offence: !!offer, permitZone, redSign });
    const warningOff = warningBlocked(officerNumber(settings().officerNumber), offer ?? undefined);
    const blocked = held
      ? (disabilityDoubles(held.code, held.description) ? null : isDisabilityOnlyRestriction(held.code, held.description) ? 'disability_only' : 'not_eligible')
      : obs && r.saved ? disabilityBlocked(obs, r.saved.meta.capturedAt, description) : null;
    return decisionSheet({
      testid: 'dismiss-sheet',
      pill: overstay || permitZone ? statusPill('overstay', offer ? `${offer.code} eligible` : undefined) : statusPill('verify', held ? 'Not timed yet' : 'No payment'),
      title: overstay || offer ? 'Dismiss offence alert' : 'Dismiss',
      onClose: () => { dismissOpen = false; app.update(); },
      body: html`<p>Choose a reason.</p>
        ${statutory && !permitZone ? html`<p class="mt-2 text-alert-strong"><span class="font-plate">${code}</span> statutory: permits do not exempt.</p>` : nothing}`,
      actions: html`${reasons.map((x) => {
        const offence = OFFENCE_DISMISS_REASONS.includes(x.reason);
        const off = x.reason === 'disability_permit' && blocked;
        const noOfficer = x.reason === 'warning' && warningOff;
        const hint = off ? DISABILITY_BLOCKED_TEXT[blocked] : noOfficer ? warningOff : offence && offer ? `${offer.code} · ${x.hint}` : x.hint;
        return html`<button type="button" class="btn-secondary h-auto flex-col items-start gap-0 text-left" data-testid=${`dismiss-${x.reason}`} ?disabled=${!!off || !!noOfficer}
          @click=${() => void (offence ? dismissOffence(x.reason)
            : x.reason === 'visitor_permit' ? dismissPermitZone('visitor_permit')
              : x.reason === 'rpa_displayed' ? openPermitForm('rpa_displayed')
                : dismissAlert(x.reason))}>
          <span>${x.label}</span><span class="text-sm font-normal text-neutral-600">${hint}</span>
        </button>`;
      })}
        <button type="button" class="btn-ghost" @click=${() => { dismissOpen = false; app.update(); }}>Cancel</button>`,
    });
  };

  const noCameraPanel = (): TemplateResult => html`${header({ title: list?.name ?? 'Scan', subtitle: 'Live camera unavailable', back: () => leave() })}
    <div class="mx-auto max-w-xl px-4 pt-4 pb-16">
    ${banner('alert', 'Live camera unavailable', cameraMessage)}
    <div class="card mt-4">
      <button type="button" class="btn-primary w-full" @click=${() => fileRef.value?.click()}>${icon('camera')} Take photo with device camera</button>
      <button type="button" class="btn-secondary mt-3 w-full" @click=${() => void startCamera()}>${icon('refresh')} Retry live camera</button>
      <button type="button" class="btn-secondary mt-3 w-full" data-testid="typed-capture" @click=${() => void typedCapture()}>${icon('keyboard')} Enter plate without photo</button>
      <p class="mt-3 text-xs text-neutral-600">If the device photo has no shutter timestamp, the time of selection is shown.</p>
    </div>
    <div class="mt-4 flex items-center justify-center gap-2">${geoBadge(false)}</div>
  </div>`;

  /** Only a scan that started the GPS watch stops it (a placeholder list returns before). */
  let geoStarted = false;
  let unsubscribePaymentRetry: (() => void) | undefined;
  let unsubscribeBackend: (() => void) | undefined;
  /**
   * WS5: the list was changed on another handset or in CommandMAPS while this scanner is open. Later
   * captures use the new version. A capture already taken is decided and recorded against the list
   * it was taken against: while one is open the new version waits (remoteList) until the scanner is
   * back to live. A list deleted elsewhere closes the scanner at that point. null: deleted.
   */
  let remoteList: PlateList | null | undefined;
  const captureOpen = () => !!pending || !(phase === 'live' || phase === 'starting' || phase === 'no_camera');
  /** False when the scanner closed because the list was deleted elsewhere. */
  const takeRemoteList = (next: PlateList | null): boolean => {
    if (next) {
      list = runList = next;
      return true;
    }
    app.toast('List removed on another device.', 'warn');
    app.navigate('/', true);
    return false;
  };
  const refreshList = async () => {
    const fresh = await findList();
    if (disposed) return;
    if (captureOpen()) {
      remoteList = fresh ?? null;
      return;
    }
    if (takeRemoteList(fresh ?? null)) app.update();
  };
  return {
    async mount() {
      const found = await findList();
      if (!found) {
        app.toast('List not found.', 'error');
        app.navigate('/', true);
        return;
      }
      // WS3 3.2: no scanning on a segment whose restrictions are not entered; report them instead.
      if (isPlaceholderList(found)) {
        app.toast('No restrictions entered · scanning off.', 'warn');
        app.navigate(`/list/${found.id}`, true);
        return;
      }
      reviewOnly = !noList && !isActiveList(found, policyContext());
      list = runList = found;
      if (melbourneRoadSegment(found)) {
        void loadMelbourneAddresses().then((index) => {
          if (!disposed && index) { melbourneAddresses = index; app.update(); }
        });
      }
      if (!noList && !reviewOnly) markListUsed(found.id);
      let lastRemote = backendState().remoteChanges;
      unsubscribeBackend = onBackendChange(() => {
        const remote = backendState().remoteChanges;
        if (remote === lastRemote) return;
        lastRemote = remote;
        void refreshList();
      });
      unsubscribePaymentRetry = onPaymentRetrySaved((scan, timing) => {
        if (!disposed && applyPaymentUpdate(scan, timing)) app.update();
      });
      unsubGeo = geo.subscribe((s) => {
        geoState = s;
        if (phase === 'live' || phase === 'starting' || phase === 'no_camera') app.update();
      });
      geo.start();
      geoStarted = true;
      unsubOcr = onOcrStatus((s) => {
        ocrStatus = s;
        if (phase === 'processing') app.update();
      });
      void warmUpOcr().catch((e: unknown) => console.warn('[ocr] warm-up failed', e));
      app.update();
      // Started before the camera so a slow or failed camera start cannot skip it.
      sampler = window.setInterval(() => sampleBeat.tick(Date.now()), 5_000);
      sampleBeat.tick(Date.now());
      // Owner 13/12/2026: plates from a patrol whose review never happened (app closed) come first.
      const restored = await restoreUnreviewed().catch(() => [] as Queued[]);
      if (restored.length && !disposed) {
        queue.push(...restored);
        app.toast(`${restored.length === 1 ? '1 plate' : `${restored.length} plates`} from your last patrol to review`, 'info');
        await reviewNext();
      } else await startCamera();
      if (disposed) return;
      clock = window.setInterval(() => {
        if (phase === 'live' || redSignCounting()) app.update();
        void showPatrolSign();
      }, 1000);
    },
    mayLeave,
    async unmount() {
      disposed = true;
      noteUndealt();
      patrolCameraRunning = false;
      cancelAdvance();
      unsubscribePaymentRetry?.();
      unsubscribeBackend?.();
      await Promise.all(listeners.splice(0).map(h => h.remove()));
      if (nativeActive) await patrol.stop();
      for (const q of queue) traceDecision(q, false, 'closed', confidenceOf(q), settings().autoReviewThreshold, q.rt?.permit ? 'permit' : q.rt?.auto ? 'timing' : 'none');
      await Promise.all(queue.splice(0).filter(({s}) => s.path).map(({s}) => patrol.release({path:s.path})));
      clearInterval(clock);
      clearInterval(sampler);
      clearTimeout(pressTimer);
      unsubGeo?.();
      unsubOcr?.();
      if (geoStarted) geo.stop();
      resultMap.close();
      await camera.stop();
      urls.revokeAll();
    },
    render() {
      queueMicrotask(syncAdvance);
      return html`
        <input ${ref(fileRef)} type="file" accept="image/*" capture="environment" class="hidden"
          @change=${(e: Event) => {
            const input = e.target as HTMLInputElement;
            const f = input.files?.[0];
            input.value = '';
            if (f) void captureFromFile(f);
          }} />
        ${cameraLayer()}
        ${phase === 'confirm' || (phase === 'saving' && !result) ? confirmPanel() : nothing}
        ${phase === 'result' || (phase === 'saving' && result) ? resultPanel() : nothing}
        ${phase === 'no_camera' ? noCameraPanel() : nothing}
        ${viewer.render()}
      `;
    },
  };
}

