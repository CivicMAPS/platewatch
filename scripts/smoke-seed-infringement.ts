/**
 * Smoke-test helper: a handset's signing key and one 702 notice issued through the real statements API,
 * as the field app sends it. Loaded with jiti from scripts/smoke-console-next.mjs; not shipped.
 */
import { newObservation } from '../src/lib/engine';
import { allocate, canonical, generateSigningKey, GENESIS_HASH, sha256Hex, signStatement, type IssueStatement } from '../src/lib/inNumber';
import { buildHandoff } from '../src/lib/infringement';
import { buildIssuedRecord } from '../src/lib/issuance';
import { offenceFor } from '../src/lib/offence';
import { toLocalIso } from '../src/lib/time';
import { signedHeaders } from '../src/lib/requestSignature';
import type { ScanRecord } from '../src/lib/types';
import { r2P, timed } from '../tests/fixtures';

type Key = Awaited<ReturnType<typeof generateSigningKey>>;
/** Requests signed by one handset's key, as the field app sends them. */
const signedBy = (key: Key, origin: string, deviceToken: string, officer: string) => async (method: string, path: string, body?: unknown): Promise<Response> => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  const u = new URL(origin + path);
  const headers = await signedHeaders(key, { method, target: u.pathname + u.search, body: text, headers: { Authorization: `Bearer ${deviceToken}`, 'X-Officer-Number': officer, 'Content-Type': 'application/json' } });
  return fetch(u, { method, headers, body: text });
};

/** A registered handset, waiting for approval: its key id and its signed requests. */
export async function smokeSigner(origin: string, deviceToken: string, officer: string, label: string) {
  const key = await generateSigningKey();
  const send = signedBy(key, origin, deviceToken, officer);
  const r = await send('POST', '/api/devices/register', { publicJwk: key.publicJwk, label, officerNumber: officer });
  if (!r.ok) throw new Error(`device register: ${r.status} ${await r.text()}`);
  return { keyId: key.keyId, send };
}

export async function smokeHandset(origin: string, deviceToken: string, officer: string) {
  const key = await generateSigningKey();
  const send = signedBy(key, origin, deviceToken, officer);
  const post = async (path: string, body: unknown) => {
    const r = await send('POST', path, body);
    const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(j)}`);
    return j ?? {};
  };
  await post('/api/devices/register', { publicJwk: key.publicJwk, label: 'Smoke handset', officerNumber: officer });
  let prevHash = GENESIS_HASH;
  let sequence = 0;

  /** Issue one 702 (no payment found) at a kerb in Little Bourke Street; returns its number. */
  const issue702 = async (plate: string) => {
    const now = Date.now();
    const list = timed({ displayId: 'smoke-inf', segment: { street: 'Little Bourke Street', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street', side: 'south', suburb: 'Melbourne' }, restrictions: [r2P({ description: 'Meter' })] });
    const seen = now - 20 * 60_000;
    const loc = { latitude: -37.81277, longitude: 144.96443, accuracy: 4, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: seen };
    const scanId = `smoke-scan-${plate}`;
    const scan = { id: scanId, listId: list.id, observationId: 'o1', plate, key: plate, ocrText: plate, ocrConfidence: 90, corrected: false, outcome: 'recorded',
      meta: { capturedAt: seen, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: loc, locationAgeMs: 0, userAgent: 'smoke', payment: { parkingArea: '645', easyPark: ['7514'], payStay: [] } },
      payment: { status: 'not_found', source: 'easypark', sourceRef: '7514', checkedAt: seen + 60_000, checkedBy: officer },
      image: new Blob(), thumb: new Blob(), sha256: 'a'.repeat(64), createdAt: seen } as unknown as ScanRecord;
    // The scan syncs first, as the handset sends it (no photo: the evidence shows as not uploaded).
    await post('/api/sync', { scans: [{ id: scanId, plate, outcome: 'recorded', listId: list.id, observationId: 'o1', sha256: scan.sha256, payment: scan.payment, meta: { ...scan.meta, officerNumber: officer } }] });
    const day = new Date(now); day.setHours(0, 0, 0, 0);
    const observation = { ...newObservation({ id: 'o1', list, plate, scanId, at: seen, instance: { restriction: list.restrictions[0]!, start: day.getTime(), end: day.getTime() + 86_400_000 - 1 } }), payment: { status: 'not_found' as const } };
    const offer = offenceFor(observation, seen);
    if (!offer) throw new Error('no offence offered');
    const handoff = buildHandoff({ handoffId: crypto.randomUUID(), list, observation, scan, offer, officerNumber: officer, device: 'smoke', vehicle: { registrationType: 'Standard', make: 'Holden', bodyType: 'Hatchback', colour: 'White' }, plateSecondEntry: { plate, at: seen + 2 * 60_000 } });
    const { number, allocation } = await allocate({ privateKey: key.privateKey, keyId: key.keyId, council: 'com', officer, sequence: sequence + 1, prevHash, now, timestamp: toLocalIso(now) });
    const record = buildIssuedRecord({ number, handoff, values: { offenceCode: '702', notes: 'Smoke test notice', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'Vehicle drove off after one photo' }, issuedAt: toLocalIso(now), council: 'com' });
    const closing = await signStatement(key.privateKey, { v: 1, type: 'issue', number, keyId: key.keyId, allocationHash: allocation.hash, recordHash: await sha256Hex(canonical(record)), timestamp: toLocalIso(now), prevHash: allocation.hash } satisfies IssueStatement);
    await post('/api/infringements/statements', { keyId: key.keyId, scanId, allocation, closing, record });
    prevHash = closing.hash;
    sequence += 1;
    return number;
  };
  /** Record how a notice was served (post needs no print), as the handset does after issue. */
  const serve = (number: string, method: 'post' | 'hand', changeReason = '') =>
    post(`/api/infringements/${encodeURIComponent(number)}/service`, { method, servedAt: toLocalIso(Date.now()), prints: method === 'post' ? 0 : 1, ...(changeReason ? { changeReason } : {}) });
  return { keyId: key.keyId, issue702, serve };
}
