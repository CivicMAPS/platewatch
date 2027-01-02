/**
 * Backend integration test against a real PostgreSQL database (docs/BACKEND.md §Testing).
 * Set PLATEWATCH_TEST_DATABASE_URL to a database this test may wipe, e.g.
 *   PLATEWATCH_TEST_DATABASE_URL=postgres://platewatch:platewatch@localhost/platewatch_test npm test
 * `npm run test:server` fails if it is not set, so CI cannot pass it silently.
 */
import { restrictionInForce } from '../src/lib/restriction';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localPhotos } from '../server/photoStorage';
import { testPaymentProvider } from '../server/paymentProvider';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { settleStripeEvent } from '../server/publicNotices';
import { signStripePayload, type CheckoutRequest, type StripeClient, type StripeConfig } from '../server/stripe';
import { raiseOverdueSoftCode1, runWatchdog, type SafetyConfig } from '../server/safety';
import { classifyLegacyNotices, createPool, migrate, txChanges, type Db } from '../server/db';
import { acceptBundle } from '../server/verify';
import { newObservation } from '../src/lib/engine';
import { allocate, canonical, GENESIS_HASH, sha256Hex, signStatement, type AmendStatement, type IssueStatement, type Signed, type AllocationStatement } from '../src/lib/inNumber';
import { issuedPhotos, type Amendment, type AmendmentChange } from '../src/lib/evidenceAmend';
import { buildHandoff, buildPermitZoneHandoff, type InfringementHandoff } from '../src/lib/infringement';
import { buildIssuedRecord, type WizardValues } from '../src/lib/issuance';
import { offenceFor } from '../src/lib/offence';
import { toLocalIso } from '../src/lib/time';
import type { IssuedRecord, Observation, PermitZoneList, ScanRecord } from '../src/lib/types';
import { at, r2P, timed } from './fixtures';
import { handsetFetch, newHandset, remember } from './handset';
import { attachPrincipal } from '../server/principal';

const URL_ = process.env.PLATEWATCH_TEST_DATABASE_URL;
/** The key id of a new handset, registered and approved. */
async function approvedKey(db: Db): Promise<string> {
  const k = await newHandset();
  await db.query("insert into devices (key_id, public_jwk, status) values ($1,$2,'approved')", [k.keyId, JSON.stringify(k.publicJwk)]);
  return k.keyId;
}
const DEVICE = 'device-token-for-tests-0123456789';
const CONSOLE = 'console-token-for-tests-0123456789';
const t = (h: number, m = 0, s = 0) => at(2026, 11, 21, h, m, s);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SAFETY: SafetyConfig = { timeZone: 'Australia/Melbourne', defaultBranch: 'parking', hotAckSeconds: 60, watchdogGraceSeconds: 20, radioEscalateSeconds: 0 };

const list = timed({
  displayId: 'com-20055',
  patrolZone: '9',
  segment: { street: 'Little Bourke Street', fromStreet: 'Swanston Street', toStreet: 'Elizabeth Street', side: 'south', suburb: 'Melbourne' },
  restrictions: [r2P({ description: 'Meter' })],
});
const loc = { latitude: -37.81277, longitude: 144.96443, accuracy: 4, altitude: null, altitudeAccuracy: null, heading: null, speed: null, timestamp: 0 };
const scan = (id: string, capturedAt: number, patch: Partial<ScanRecord> = {}): ScanRecord =>
  ({
    id, listId: list.id, observationId: 'o1', plate: 'QXS987', key: 'QXS987', ocrText: 'QXS987', ocrConfidence: 90, corrected: false, outcome: 'recorded',
    meta: { capturedAt, capturedAtLocal: '', timeZone: 'Australia/Melbourne', location: loc, locationAgeMs: 0, userAgent: 't', payment: { parkingArea: '645', easyPark: ['7514'], payStay: [] } },
    image: new Blob(), thumb: new Blob(), sha256: 'a'.repeat(64), createdAt: capturedAt, ...patch,
  }) as ScanRecord;
const VEH = { registrationType: 'Standard', make: 'Holden', bodyType: 'Hatchback', colour: 'White' };

const LINK_SECRET = 'public-link-secret-for-tests-0123456789';
const STRIPE: StripeConfig = { secretKey: 'sk_test_x', webhookSecret: 'whsec_test', accounts: { com: 'acct_com' }, publicUrl: 'https://pw.example', live: false };
const checkouts: CheckoutRequest[] = [];
const fakeStripe: StripeClient = {
  async createCheckout(r) {
    checkouts.push(r);
    return { id: `cs_test_${checkouts.length}`, url: `https://checkout.stripe.com/c/pay/cs_test_${checkouts.length}`, livemode: false };
  },
};

describe.runIf(!!URL_)('PlateWatch backend (PostgreSQL)', () => {
  let db: Db;
  let photoDirectory: string;
  let server: Server;
  let base = '';
  let key: Awaited<ReturnType<typeof newHandset>>;
  let prevHash = GENESIS_HASH;
  let seq = 0;

  const call = async (method: string, path: string, opts: { body?: unknown; token?: string; staff?: string; device?: boolean; raw?: Buffer; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${opts.token ?? (opts.staff ? CONSOLE : DEVICE)}`, ...(opts.headers ?? {}) };
    if (opts.staff) headers['X-Staff-Id'] = opts.staff;
    if (opts.device !== false && !opts.staff && key) headers['X-Device-Key'] = key.keyId;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await handsetFetch(base + path, { method, headers, body: opts.raw ? new Uint8Array(opts.raw) : opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : null) as Record<string, any> };
  };
  const sup = 'S1'; // team supervisor, team A

  const nextAllocation = async (now: number, opts: { prev?: string; sequence?: number } = {}) => {
    const sequence = opts.sequence ?? seq + 1;
    const out = await allocate({ privateKey: key.privateKey, keyId: key.keyId, council: 'com', officer: '4471', sequence, prevHash: opts.prev ?? prevHash, now, timestamp: toLocalIso(now) });
    return out;
  };
  const commit = (a: Signed) => {
    prevHash = a.hash;
    if (a.statement.type === 'allocation') seq = (a.statement as AllocationStatement).sequence;
  };
  const close = async (number: string, allocationHash: string, record: unknown | null, now: number) => {
    const st: IssueStatement = { v: 1, type: record ? 'issue' : 'cancel', number, keyId: key.keyId, allocationHash, ...(record ? { recordHash: await sha256Hex(canonical(record)) } : {}), timestamp: toLocalIso(now), prevHash };
    return signStatement(key.privateKey, st);
  };

  const first = scan('s1', t(8, 20, 5), { payment: { status: 'not_found', source: 'easypark', sourceRef: '7514', checkedAt: t(8, 21), checkedBy: '4471' } });
  const obs702: Observation = { ...newObservation({ id: 'o1', list, plate: 'QXS987', scanId: 's1', at: t(8, 20, 5), instance: { restriction: list.restrictions[0]!, start: t(7), end: t(22) } }), payment: { status: 'not_found' } };
  const handoff702 = (): InfringementHandoff =>
    buildHandoff({ handoffId: crypto.randomUUID(), list, observation: obs702, scan: first, offer: offenceFor(obs702, t(8, 20, 5))!, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(8, 22) } });
  const values = (code: '701' | '702'): WizardValues => ({ offenceCode: code, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'Vehicle drove off after one photo' });

  /** Allocate + issue one 702 and return its number. */
  const issue702 = async (opts: { reissueOf?: string; test?: boolean } = {}) => {
    const now = t(8, 24);
    const { number, allocation } = await nextAllocation(now);
    commit(allocation);
    const record = buildIssuedRecord({ number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 26)), council: 'com', ...(opts.test ? { test: true } : {}), ...(opts.reissueOf ? { reissueOf: opts.reissueOf, reissueReason: 'incorrect_vehicle_details' as const } : {}) });
    const closing = await close(number, allocation.hash, record, t(8, 26));
    const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation, closing, record } });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    commit(closing);
    return number;
  };

  beforeAll(async () => {
    db = createPool(URL_!);
    await db.query('drop schema public cascade; create schema public;');
    await migrate(db);
    photoDirectory = await mkdtemp(join(tmpdir(), 'platewatch-photos-test-'));
    const handler = createApp(db, { publicNotices: { linkSecret: LINK_SECRET, stripe: { client: fakeStripe, config: STRIPE } }, publicDir: 'server/public', photos: localPhotos(photoDirectory), payments: testPaymentProvider(db), council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', now: () => t(9), safety: SAFETY, offences: [{ code: '701', label: 'Overstay time limit' }], sharedHistory: true });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    key = await newHandset();
    // Roster: the first entry bootstraps with the console token alone; the rest need a manager.
    const roster = [
      { id: 'S1', name: 'Sgt Lee', role: 'team_supervisor', team: 'A' },
      { id: 'S2', name: 'Sgt Ng', role: 'team_supervisor', team: 'B' },
      { id: 'D1', name: 'Dispatcher Kim', role: 'dispatch' },
      { id: 'CL1', name: 'Compliance Lead Rao', role: 'compliance_lead' },
      { id: 'O4471', name: 'Officer 4471', role: 'officer', officerNumber: '4471', team: 'A' },
      { id: 'O5123', name: 'Officer 5123', role: 'officer', officerNumber: '5123', team: 'B' },
      { id: 'O6001', name: 'Officer 6001', role: 'officer', officerNumber: '6001', team: 'A' },
    ];
    for (const [i, st] of roster.entries()) expect((await call('POST', '/api/console/staff', { body: st, token: CONSOLE, device: false, ...(i ? { staff: 'S1' } : {}) })).status).toBe(200);
    // On duty by radio (D52): the Roster tick is gone since the console switchover.
    for (const id of ['S1', 'S2', 'D1']) expect((await call('POST', `/api/duty/officers/${id}/sign-on`, { staff: 'S1', body: {} })).json).toMatchObject({ status: 'on' });
  });

  afterAll(async () => {
    if (photoDirectory) await rm(photoDirectory, { recursive: true, force: true });
    await new Promise((r) => server?.close(r));
    await db?.end();
  });

  it('rejects wrong tokens and staff without a role', async () => {
    expect((await call('GET', '/api/devices/me', { token: 'nope' })).status).toBe(401);
    expect((await call('GET', '/api/console/summary', { token: DEVICE, device: false, headers: { 'X-Staff-Id': 'S1' } })).status).toBe(401);
    expect((await call('GET', '/api/console/summary', { token: CONSOLE, device: false })).status).toBe(400);
    expect((await call('GET', '/api/console/summary', { staff: 'nobody' })).status).toBe(401);
    expect((await call('GET', '/api/console/summary', { staff: 'O4471' })).status).toBe(403);
    expect((await call('POST', '/api/console/staff', { token: CONSOLE, device: false, body: { id: 'X', name: 'X', role: 'dispatch' } })).status).toBe(400);
    const dir = await call('GET', '/api/console/directory', { token: CONSOLE, device: false });
    expect(dir.json).toMatchObject({ bootstrap: false });
    expect(dir.json.staff.map((x: { id: string }) => x.id).sort()).toEqual(['CL1', 'D1', 'S1', 'S2']);
    expect((await call('GET', '/api/health', { device: false })).json).toMatchObject({ ok: true, council: 'com', features: ['tag-permits', 'handoff-1.1', 'handoff-1.2', 'handoff-1.3', 'field-permits', 'infringement-times', 'evidence-amendments', 'permit-dates', 'visitor-tags'] });
    // OQ30-8: the council's offence labels, for devices only.
    expect((await call('GET', '/api/offences', { token: 'wrong', device: false })).status).toBe(401);
    expect((await call('GET', '/api/offences')).json).toEqual({ offences: [{ code: '701', label: 'Overstay time limit' }] });
  });

  it('a device key is pending until a supervisor approves it; numbers are refused meanwhile', async () => {
    const reg = await call('POST', '/api/devices/register', { body: { publicJwk: key.publicJwk, label: 'Galaxy S26 test', officerNumber: '4471' } });
    expect(reg.json).toMatchObject({ keyId: key.keyId, status: 'pending', council: 'com' });
    const { allocation } = await nextAllocation(t(8, 24));
    const refused = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation } });
    expect(refused).toMatchObject({ status: 403, json: { error: 'device_not_approved' } });
    expect((await call('POST', `/api/console/devices/${key.keyId}/decision`, { staff: 'D1', body: { approve: true } })).status).toBe(403);
    expect((await call('POST', `/api/console/devices/${key.keyId}/decision`, { staff: sup, body: { approve: true } })).json).toEqual({ status: 'approved' });
  });

  it('lets a roster manager set and clear a patrol-area default scoped to the handset officer', async () => {
    const path = '/api/console/staff/O4471/patrol-area';
    const patrolArea = { type: 'patrol_zone', value: '10' };
    expect((await call('POST', path, { staff: 'D1', body: { patrolArea } })).status).toBe(403);
    expect((await call('POST', path, { staff: sup, body: { patrolArea: { type: 'rpa', value: 'invalid' } } })).status).toBe(422);
    expect((await call('POST', path, { staff: sup, body: { patrolArea } })).json).toEqual({ patrolArea });
    expect((await call('GET', '/api/devices/me')).json).toMatchObject({ patrolArea });
    expect((await call('GET', '/api/devices/me', { headers: { 'X-Officer-Number': '5123' } })).json).toMatchObject({ patrolArea: null });
    const roster = await call('GET', '/api/console/staff', { staff: sup });
    expect(roster.json.staff).toContainEqual(expect.objectContaining({ id: 'O4471', patrolArea }));
    expect((await call('POST', path, { staff: sup, body: { patrolArea: null } })).json).toEqual({ patrolArea: null });
    expect((await call('GET', '/api/devices/me')).json).toMatchObject({ patrolArea: null });
  });

  it('accepts a missing-restrictions report with its sign photo, once; staff see it and the photo (WS3 3.2)', async () => {
    const jpeg = Buffer.from('fake-jpeg-bytes');
    const sha = createHash('sha256').update(jpeg).digest('hex');
    const report = { listId: 'com-20055-s', displayId: 'com-20055', street: 'Little Bourke Street', fromStreet: 'Swanston St', toStreet: 'Elizabeth St', suburb: 'Melbourne', listedSide: 'south', side: 'north', note: '2P sign', officerNumber: '4471', reportedAt: t(9), location: { lat: -37.81, lng: 144.96, accuracyM: 5 }, photo: { sha256: sha, jpegBase64: jpeg.toString('base64') } };
    expect((await call('PUT', '/api/restriction-reports/rr1', { body: { ...report, photo: { sha256: '0'.repeat(64), jpegBase64: report.photo.jpegBase64 } } })).status).toBe(422);
    expect((await call('PUT', '/api/restriction-reports/rr1', { body: { ...report, photo: undefined } })).status).toBe(400);
    expect((await call('PUT', '/api/restriction-reports/rr1', { body: report })).json).toEqual({ id: 'rr1', received: true });
    expect((await call('PUT', '/api/restriction-reports/rr1', { body: report })).json).toEqual({ id: 'rr1', received: true });
    const list = await call('GET', '/api/console/restriction-reports', { staff: sup });
    expect(list.json.reports).toHaveLength(1);
    expect(list.json.reports[0]).toMatchObject({ id: 'rr1', displayId: 'com-20055', side: 'north', sideCorrected: true, note: '2P sign', photoSha256: sha, officerNumber: '4471' });
    const photo = await fetch(`${base}/api/console/restriction-reports/rr1/photo`, { headers: { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': sup } });
    expect(Buffer.from(await photo.arrayBuffer()).equals(jpeg)).toBe(true);
  });

  it('decision 3c: a manager links a report to its published list or closes it with a reason; each report keeps its own trail', async () => {
    const jpeg = Buffer.from('fake-sign-for-settling');
    const sha = createHash('sha256').update(jpeg).digest('hex');
    const send = (id: string, street: string) => call('PUT', `/api/restriction-reports/${id}`, { body: { kind: 'missing_list', street, fromStreet: 'Demo Rd', toStreet: 'Example Pde', suburb: 'Testville', side: 'north', officerNumber: '4471', reportedAt: t(9), location: null, photo: { sha256: sha, jpegBase64: jpeg.toString('base64') } } });
    const open0 = Number((await call('GET', '/api/console/summary', { staff: sup })).json.reports_open);
    await send('st1', 'Sample Street');
    await send('st1', 'Sample Street');
    await send('st2', 'Trial Street');
    expect((await call('GET', '/api/console/summary', { staff: sup })).json.reports_open).toBe(open0 + 2);
    const trail = (id: string) => call('GET', `/api/console/restriction-reports/${id}/audit`, { staff: 'D1' }).then((r) => r.json.audit as { action: string; actor: string; role: string }[]);
    // Received once, as the officer who sent it, however often the handset resends.
    expect(await trail('st1')).toEqual([expect.objectContaining({ action: 'report_received', actor: 'officer 4471', role: 'officer' })]);
    // Dispatch reads; only managers settle.
    expect((await call('POST', '/api/console/restriction-reports/st1/close', { staff: 'D1', body: { reason: 'duplicate' } })).status).toBe(403);
    expect((await call('POST', '/api/console/restriction-reports/st1/close', { staff: sup, body: { reason: 'nope' } })).status).toBe(422);
    expect((await call('POST', '/api/console/restriction-reports/st1/close', { staff: sup, body: { reason: 'other' } })).json).toMatchObject({ error: 'note' });
    expect((await call('POST', '/api/console/restriction-reports/st1/close', { staff: sup, body: { reason: 'duplicate', note: 'Same as an earlier report' } })).json).toEqual({ id: 'st1', status: 'closed' });
    expect((await call('POST', '/api/console/restriction-reports/st1/close', { staff: sup, body: { reason: 'duplicate' } })).status).toBe(409);
    expect((await call('POST', '/api/console/restriction-reports/none/close', { staff: sup, body: { reason: 'duplicate' } })).status).toBe(404);
    // Linked only to a kerb list published from the console.
    expect((await call('POST', '/api/console/restriction-reports/st2/link', { staff: sup, body: { listId: 'not-a-list' } })).status).toBe(422);
    // Never to a list of vehicles: the report stays open (reported signs, brief C).
    await db.query(`insert into lists (id, type, source, body, updated_at, change_no) select v.id, v.type, 'system', jsonb_build_object('id', v.id, 'type', v.type, 'name', v.name) || v.body, now(), 0
      from (values ('kerb-trial', 'timed', 'Trial Street published', $1::jsonb), ('zone-trial', 'permit_zone', 'Trial Street permit zone', '{}'), ('hot-trial', 'hot', 'Trial Street vehicles', '{"entries":[]}'), ('allow-trial', 'allow', 'Trial Street permits', '{"entries":[]}')) v(id, type, name, body)`,
    [JSON.stringify({ restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], allDay: false, startTime: '08:00', endTime: '18:00', description: '' }] })]);
    for (const id of ['hot-trial', 'allow-trial']) expect((await call('POST', '/api/console/restriction-reports/st2/link', { staff: sup, body: { listId: id } })).status, id).toBe(422);
    expect((await call('GET', '/api/console/restriction-reports', { staff: sup })).json.reports.find((r: { id: string }) => r.id === 'st2')).toMatchObject({ status: 'open', publishedListType: null, publishedSigns: [] });
    expect((await call('POST', '/api/console/restriction-reports/st2/link', { staff: sup, body: { listId: 'kerb-trial' } })).json).toEqual({ id: 'st2', status: 'published' });
    const reports = (await call('GET', '/api/console/restriction-reports', { staff: 'D1' })).json;
    expect(reports.closeReasons).toMatchObject({ duplicate: 'Duplicate report', other: 'Other' });
    expect(reports.reports.find((r: { id: string }) => r.id === 'st1')).toMatchObject({ status: 'closed', closeReason: 'duplicate', closeNote: 'Same as an earlier report', resolvedBy: expect.stringContaining('(S1)') });
    expect(reports.reports.find((r: { id: string }) => r.id === 'st2')).toMatchObject({ status: 'published', publishedListId: 'kerb-trial', publishedListName: 'Trial Street published', publishedListType: 'timed', publishedSigns: [expect.stringMatching(/^2P .*Mon-Fri/)] });
    expect((await trail('st2')).map((e) => e.action)).toEqual(['report_published', 'report_received']);
    expect((await call('GET', '/api/console/summary', { staff: sup })).json.reports_open).toBe(open0);
    // Reopened by a manager (owner 01/01/2027), published or closed; the trail keeps how it was settled.
    const report = async (id: string) => (await call('GET', '/api/console/restriction-reports', { staff: sup })).json.reports.find((r: { id: string }) => r.id === id);
    const reopen = (id: string, staff = sup) => call('POST', `/api/console/restriction-reports/${id}/reopen`, { staff });
    expect((await reopen('st2', 'D1')).status).toBe(403);
    expect((await reopen('st2')).json).toEqual({ id: 'st2', status: 'open' });
    expect(await report('st2')).toMatchObject({ status: 'open', publishedListId: null, resolvedBy: null, resolvedAt: null });
    expect((await trail('st2'))[0]).toMatchObject({ action: 'report_reopened', actor: expect.stringContaining('(S1)'), data: { was: 'published', listId: 'kerb-trial' } });
    expect((await reopen('st2')).json).toMatchObject({ error: 'open' });
    expect((await reopen('none')).status).toBe(404);
    expect((await call('POST', '/api/console/restriction-reports/st2/link', { staff: sup, body: { listId: 'zone-trial' } })).status).toBe(200);
    expect(await report('st2')).toMatchObject({ publishedListType: 'permit_zone', publishedSigns: [expect.stringMatching(/^permit zone/i)] });
    // A link made to a vehicle list before that was refused, and a list deleted since.
    await db.query("update restriction_reports set published_list_id = 'hot-trial' where id = 'st2'");
    expect(await report('st2')).toMatchObject({ publishedListType: 'hot', publishedSigns: [] });
    await db.query("update lists set deleted_at = now() where id = 'hot-trial'");
    expect(await report('st2')).toMatchObject({ publishedListType: null, publishedSigns: [] });
    expect((await reopen('st1')).json).toEqual({ id: 'st1', status: 'open' });
    expect((await trail('st1'))[0]).toMatchObject({ data: { was: 'closed', reason: 'duplicate' } });
    for (const id of ['st1', 'st2']) if ((await report(id)).status === 'open') await call('POST', `/api/console/restriction-reports/${id}/close`, { staff: sup, body: { reason: 'duplicate' } });
    expect((await call('GET', '/api/console/summary', { staff: sup })).json.reports_open).toBe(open0);
    expect((await call('GET', '/api/console/restriction-reports/none/audit', { staff: sup })).status).toBe(404);
    // Later tests count the published lists: this one goes.
    await db.query("delete from lists where id like '%-trial'");
  });

  it('an end of a section placed on the map keeps who placed it when the kerb comes back from PostgreSQL (review of PR #197)', async () => {
    const end = (lng: number) => ({ lat: -37.81, lng, source: 'map' as const, at: 100, officer: '111' });
    const base = {
      id: 'jsonb-kerb', type: 'timed', name: '', notes: '', createdAt: 1, updatedAt: 1, allowListIds: [], restrictions: [],
      segment: { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: '' },
      untimedControls: [{ control: 'bus_zone', label: 'Bus zone', days: [1], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'part', section: { a: end(144.96), b: end(144.961) } }],
    };
    const stored = (await db.query('select $1::jsonb as body', [JSON.stringify(base)])).rows[0].body;
    expect(Object.keys(stored.untimedControls[0].section.a)).not.toEqual(Object.keys(end(1)));
    const { buildKerbList, draftFromList, readKerbDraft } = await import('../src/lib/kerbForm');
    const draft = readKerbDraft(JSON.parse(JSON.stringify({ ...draftFromList(stored), suburb: 'Testville' })));
    const saved = buildKerbList(draft, { base: stored, id: stored.id, now: 200, from: 'test', officer: '222' });
    expect(saved.segment.suburb).toBe('Testville');
    expect(saved.untimedControls).toEqual(base.untimedControls);
  });

  it('decisions 3e and 3f: a manager publishes one kerb list from the console form; from a report, the report is marked published in the same transaction', async () => {
    const jpeg = Buffer.from('fake-sign-for-the-kerb-form');
    const sha = createHash('sha256').update(jpeg).digest('hex');
    const report = { kind: 'missing_list', street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', suburb: 'Testville', side: 'north', note: '2P 8am-6pm Mon-Sat', officerNumber: '4471', reportedAt: t(9), location: { lat: -37.81, lng: 144.96, accuracyM: 6 }, photo: { sha256: sha, jpegBase64: jpeg.toString('base64') } };
    expect((await call('PUT', '/api/restriction-reports/kf1', { body: report })).json).toEqual({ id: 'kf1', received: true });
    const row = { id: 'r1', code: '2P', limit: '', days: [1, 2, 3, 4, 5, 6], allDay: false, startTime: '08:00', endTime: '18:00', grace: '5', spaceType: 'timed', description: '' };
    const kerb = { street: 'Sample Street', fromStreet: 'Demo Rd', toStreet: 'Example Pde', side: 'north', suburb: 'Testville', patrolZone: '9', patrolZoneName: 'Flagstaff', restrictions: [row], startAtReport: true };
    const publish = (body: unknown, staff = sup) => call('POST', '/api/console/lists/kerb', { staff, body });
    // Managers only; the form's own checks apply on the server too.
    expect((await publish({ kerb, reportId: 'kf1' }, 'D1')).status).toBe(403);
    expect((await publish({ kerb: { ...kerb, toStreet: '' }, reportId: 'kf1' })).json).toMatchObject({ error: 'kerb', details: { problems: { toStreet: 'Required.' } } });
    // A code that gives no allowance needs one typed. NS is a sign without a time limit (field report 03/01/2027, tests/redSignRows.test.ts).
    expect((await publish({ kerb: { ...kerb, restrictions: [{ ...row, code: 'LZ', limit: '' }] } })).json).toMatchObject({ error: 'kerb', message: expect.stringContaining('allowance') });
    expect((await publish({ kerb, reportId: 'none' })).status).toBe(404);
    const out = (await publish({ kerb, reportId: 'kf1' })).json;
    expect(out).toMatchObject({ id: expect.stringMatching(/^kerb-/), name: 'N SAMPLE ST, demo rd & example pde', reportId: 'kf1', position: 'report' });
    // A system list, with the allowance from the sign code and the report's location as its start position.
    const opened = (await call('GET', `/api/console/lists/${out.id}`, { staff: sup })).json;
    expect(opened).toMatchObject({ type: 'timed', source: 'system', editable: true, facts: { scansToday: 0, reports: 1 } });
    expect(opened.list).toMatchObject({ patrolZone: '9', segment: { side: 'north', points: [{ lat: -37.81, lng: 144.96 }] }, restrictions: [{ code: '2P', limitMinutes: 120, graceMinutes: 5, spaceType: 'timed' }], allowListIds: [] });
    expect((await call('GET', `/api/console/lists/${out.id}`, { staff: 'D1' })).json.editable).toBe(false);
    // The report: published, with the list, by whom; its trail and the list's trail both record it.
    const rep = (await call('GET', '/api/console/restriction-reports', { staff: sup })).json.reports.find((r: { id: string }) => r.id === 'kf1');
    expect(rep).toMatchObject({ status: 'published', publishedListId: out.id, publishedListName: out.name, resolvedBy: expect.stringContaining('(S1)') });
    expect((await call('GET', '/api/console/restriction-reports/kf1/audit', { staff: sup })).json.audit.map((e: { action: string }) => e.action)).toEqual(['report_published', 'report_received']);
    expect((await call('GET', `/api/console/lists/${out.id}/audit`, { staff: 'D1' })).json.audit).toEqual([expect.objectContaining({ action: 'list_published', data: { name: out.name, reportId: 'kf1', position: 'report' } })]);
    // Settled once: a second publish for the report is refused and publishes nothing.
    expect((await publish({ kerb: { ...kerb, side: 'south' }, reportId: 'kf1' })).json).toMatchObject({ error: 'not_open' });
    // The same kerb (cross streets in either order) is never published twice.
    expect((await publish({ kerb: { ...kerb, fromStreet: 'Example Parade', toStreet: 'Demo Road' } })).json).toMatchObject({ error: 'duplicate_name', details: { lists: [{ id: out.id }] } });
    // Streets of the same names in another suburb are another kerb; with no suburb given it may be this one.
    const away = { ...kerb, street: 'Twin Street', suburb: 'Farville', roadSegmentId: '77' };
    const first = await publish({ kerb: away });
    expect(first.json.id).toMatch(/^kerb-/);
    expect((await call('GET', '/api/console/lists', { staff: sup })).json.lists.find((l: { id: string }) => l.id === first.json.id)).toMatchObject({ roadSegmentId: '77', segment: { suburb: 'Farville' } });
    expect((await publish({ kerb: { ...away, suburb: 'Nearville' } })).status).toBe(200);
    expect((await publish({ kerb: { ...away, suburb: '' } })).json).toMatchObject({ error: 'duplicate_name' });
    await db.query("delete from lists where body->'segment'->>'street' = 'Twin Street'");
    const kerbs = async () => (await db.query("select count(*)::int as n from lists where type = 'timed' and deleted_at is null and body->'segment'->>'street' = 'Sample Street'")).rows[0].n;
    expect(await kerbs()).toBe(1);

    // Edit: from the version opened; From is the east end where both end points are known.
    const edit = (body: unknown) => call('PUT', `/api/console/lists/${out.id}/kerb`, { staff: sup, body });
    const draft = { ...kerb, startAtReport: false, restrictions: [{ ...row, limit: '90' }], rpa: '12' };
    expect((await edit({ kerb: draft, baseUpdatedAt: opened.updatedAt - 1 })).json).toMatchObject({ error: 'changed' });
    const saved = (await edit({ kerb: draft, baseUpdatedAt: opened.updatedAt })).json;
    expect(saved).toMatchObject({ id: out.id, name: out.name });
    const again = (await call('GET', `/api/console/lists/${out.id}`, { staff: sup })).json;
    expect(again.list).toMatchObject({ rpa: '12', restrictions: [{ id: 'r1', limitMinutes: 90 }], segment: { points: [{ lat: -37.81, lng: 144.96 }] } });
    // A second report of this kerb: its sign is added to this list, and the report is published with it (brief C).
    expect((await call('PUT', '/api/restriction-reports/kf2', { body: report })).json).toEqual({ id: 'kf2', received: true });
    const loading = { id: 's1', control: 'loading_zone', extent: 'part', days: [1, 2, 3, 4, 5, 6], allDay: false, startTime: '08:00', endTime: '18:00', minutes: '15', description: 'Arrow left' };
    const two = { ...draft, signs: [loading] };
    expect((await edit({ kerb: two, baseUpdatedAt: again.updatedAt, reportId: 'kf1' })).json).toMatchObject({ error: 'not_open' });
    expect((await edit({ kerb: two, baseUpdatedAt: again.updatedAt - 1, reportId: 'kf2' })).json).toMatchObject({ error: 'changed' });
    const reports = async () => (await call('GET', '/api/console/restriction-reports', { staff: sup })).json.reports as { id: string }[];
    expect((await reports()).find((r) => r.id === 'kf2')).toMatchObject({ status: 'open' });
    expect((await edit({ kerb: two, baseUpdatedAt: again.updatedAt, reportId: 'kf2' })).json).toMatchObject({ id: out.id, reportId: 'kf2' });
    expect((await reports()).find((r) => r.id === 'kf2')).toMatchObject({ status: 'published', publishedListId: out.id, publishedSigns: [expect.stringContaining('2P'), expect.stringMatching(/loading zone.*15 min/i)] });
    expect((await call('GET', `/api/console/lists/${out.id}/audit`, { staff: 'D1' })).json.audit[0]).toMatchObject({ action: 'list_edited', data: { reportId: 'kf2' } });
    // Two end points with From at the west end: refused, nothing written.
    await db.query(`update lists set body = jsonb_set(body, '{segment,points}', '[{"lat":-37.81,"lng":144.95},{"lat":-37.81,"lng":144.96}]') where id = $1`, [out.id]);
    const third = (await call('GET', `/api/console/lists/${out.id}`, { staff: sup })).json;
    expect((await edit({ kerb: draft, baseUpdatedAt: third.updatedAt })).json).toMatchObject({ error: 'direction', message: expect.stringContaining('east end') });
    // Swapping From and To swaps the end points with them: now east to west.
    expect((await edit({ kerb: { ...draft, fromStreet: 'Example Pde', toStreet: 'Demo Rd' }, baseUpdatedAt: third.updatedAt })).status).toBe(200);
    expect((await call('GET', `/api/console/lists/${out.id}`, { staff: sup })).json.list.segment).toMatchObject({ fromStreet: 'Example Pde', points: [{ lng: 144.96 }, { lng: 144.95 }] });
    // Codex P2 on #112: the payment is checked as it will be saved. Meters keep their links, so a
    // zone whose only meter is removed is refused, though the draft alone looks fine.
    await db.query(`update lists set body = jsonb_set(body, '{payment}', $2::jsonb) where id = $1`, [out.id,
      JSON.stringify({ easyPark: [], payStay: [{ zone: 'Z-A' }, { zone: 'Z-B' }], meters: [{ id: 'M-A', easyPark: [], payStay: ['Z-A'] }, { id: 'M-B', easyPark: [], payStay: ['Z-B'] }] })]);
    const fourth = (await call('GET', `/api/console/lists/${out.id}`, { staff: sup })).json;
    const paid = { ...draft, fromStreet: 'Example Pde', toStreet: 'Demo Rd', payStay: 'Z-A, Z-B' };
    expect((await edit({ kerb: { ...paid, meters: 'M-A' }, baseUpdatedAt: fourth.updatedAt })).json).toMatchObject({ error: 'kerb', details: { problems: { payment: expect.any(String) } } });
    expect((await edit({ kerb: { ...paid, meters: 'M-A, M-B' }, baseUpdatedAt: fourth.updatedAt })).status).toBe(200);
    // Permit and hot lists are not edited here.
    expect((await call('PUT', '/api/console/lists/none/kerb', { staff: sup, body: { kerb: draft, baseUpdatedAt: 1 } })).status).toBe(404);
    // Later tests count the published lists: this one goes.
    await db.query('delete from lists where id = $1', [out.id]);
  });


  it('decision 3h: a person\'s trail has two views, about them and by them, kept apart', async () => {
    type Row = { action: string; actor: string; entity: string };
    const view = (id: string, v?: string) => call('GET', `/api/console/staff/${id}/audit${v ? `?view=${v}` : ''}`, { staff: 'D1' });
    // By them: what the supervisor did, on any record, and only that.
    const bySup = (await view(sup, 'by')).json.audit as Row[];
    expect(bySup.length).toBeGreaterThan(0);
    expect(bySup.every((r) => r.actor.endsWith(`(${sup})`))).toBe(true);
    expect(bySup.some((r) => r.entity === 'restriction_report')).toBe(true);
    // An officer's own handset actions are theirs (actor "officer <number>"), not on their record.
    const byOfficer = (await view('O4471', 'by')).json.audit as Row[];
    expect(byOfficer.some((r) => r.action === 'report_received' && r.actor === 'officer 4471')).toBe(true);
    const aboutOfficer = (await view('O4471')).json.audit as Row[];
    expect(aboutOfficer.some((r) => r.action === 'report_received')).toBe(false);
    expect(aboutOfficer.every((r) => r.entity === 'staff')).toBe(true);
    expect((await view('O4471', 'about')).json.audit).toEqual(aboutOfficer);
    expect((await view('O4471', 'all')).status).toBe(400);
    // Officers may not read either view.
    expect((await call('GET', `/api/console/staff/${sup}/audit?view=by`, { staff: 'O4471' })).status).toBe(403);
  });
  it('decision 3c: a missing list is reported with no list named; a restrictions report still needs its list', async () => {
    const jpeg = Buffer.from('fake-sign-for-a-missing-list');
    const sha = createHash('sha256').update(jpeg).digest('hex');
    const missing = { kind: 'missing_list', street: 'Acland Street', fromStreet: 'Barkly St', toStreet: 'Carlisle St', suburb: 'St Kilda', side: 'east', note: '2P 8am-6pm', officerNumber: '4471', reportedAt: t(9), location: null, photo: { sha256: sha, jpegBase64: jpeg.toString('base64') } };
    expect((await call('PUT', '/api/restriction-reports/ml1', { body: { ...missing, kind: 'other' } })).status).toBe(400);
    expect((await call('PUT', '/api/restriction-reports/ml1', { body: { ...missing, street: '' } })).status).toBe(422);
    // Without the kind it is a restrictions report, which names its list.
    expect((await call('PUT', '/api/restriction-reports/ml1', { body: { ...missing, kind: undefined } })).json).toMatchObject({ message: 'listedSide is required.' });
    expect((await call('PUT', '/api/restriction-reports/ml1', { body: missing })).json).toEqual({ id: 'ml1', received: true });
    const reports = (await call('GET', '/api/console/restriction-reports', { staff: sup })).json.reports;
    expect(reports.find((r: { id: string }) => r.id === 'ml1')).toMatchObject({ kind: 'missing_list', listId: null, listedSide: null, side: 'east', sideCorrected: false, street: 'Acland Street', fromStreet: 'Barkly St', toStreet: 'Carlisle St' });
  });

  it('known-vehicle tags sync; a supervisor removes one with a reason; handsets pull the removal (WS3 4.3)', async () => {
    const tag = { plate: 'TAG001', kind: 'disability', createdAt: t(8), sourceScanId: 'st1', confirmedDay: '2026-11-21' };
    expect((await call('PUT', '/api/tags/TAG001', { body: tag })).json).toEqual({ key: 'TAG001', removed: false, permits: true, fieldPermits: true });
    const listed = await call('GET', '/api/console/tags', { staff: sup });
    expect(listed.json.tags).toContainEqual(expect.objectContaining({ key: 'TAG001', kind: 'disability', removedAt: null }));
    expect(listed.json.reasons).toMatchObject({ permit_invalid: 'Permit no longer valid', vehicle_sold: 'Vehicle sold / plate transferred', tagged_in_error: 'Tagged in error', other: 'Other' });
    expect((await call('POST', '/api/console/tags/TAG001/remove', { staff: 'D1', body: { reason: 'permit_invalid' } })).status).toBe(403);
    expect((await call('POST', '/api/console/tags/TAG001/remove', { staff: sup, body: { reason: 'other' } })).status).toBe(400);
    expect((await call('POST', '/api/console/tags/TAG001/remove', { staff: sup, body: { reason: 'vehicle_sold' } })).json).toEqual({ key: 'TAG001', removed: true });
    const audit = await call('GET', '/api/console/audit', { staff: sup });
    expect(audit.json.audit[0]).toMatchObject({ action: 'tag_removed', entity_id: 'TAG001' });
    const pulled = await call('GET', '/api/tags/removals?since=0');
    expect(pulled.json.removals.map((x: { key: string }) => x.key)).toContain('TAG001');
    expect((await call('GET', `/api/tags/removals?since=${pulled.json.cursor}`)).json.removals).toEqual([]);
    // An older copy of the tag from another handset stays removed; a new tag made later brings it back.
    expect((await call('PUT', '/api/tags/TAG001', { body: tag })).json).toEqual({ key: 'TAG001', removed: true, permits: true, fieldPermits: true });
    expect((await call('PUT', '/api/tags/TAG001', { body: { ...tag, createdAt: Date.now() + 60_000 } })).json).toEqual({ key: 'TAG001', removed: false, permits: true, fieldPermits: true });
    // Not confirmed at a vehicle check on a handset.
    expect((await call('POST', '/api/tags/TAG001/remove', { body: { reason: 'bogus' } })).status).toBe(400);
    expect((await call('POST', '/api/tags/TAG001/remove', { body: { reason: 'not_confirmed', at: Date.now() + 120_000 } })).json).toEqual({ key: 'TAG001', removed: true });
    expect((await call('GET', '/api/console/tags', { staff: sup })).json.tags.find((x: { key: string }) => x.key === 'TAG001')).toMatchObject({ removalReason: 'not_confirmed' });
  });

  it('a tag names its officer and the sighting behind it, and a plate lists its sightings', async () => {
    const put = (key: string, body: Record<string, unknown> = {}, headers?: Record<string, string>) =>
      call('PUT', `/api/tags/${key}`, { body: { plate: key, kind: 'emergency', createdAt: t(9), ...body }, headers });
    const seen = (id: string, plate: string, officer: string, source: string | null) => db.query(
      `insert into scans (id, plate, plate_key, outcome, captured_at, sha256, data, officer_number, officer_source) values ($1,$2,$2,'recorded',to_timestamp($3 / 1000.0),'x','{}',$4,$5)`, [id, plate, t(8), officer, source]);
    await seen('ofc-1', 'OFC002', '5123', 'capture');
    await seen('ofc-2', 'OFC003', '5123', 'upload');
    await seen('ofc-3', 'OFC003', '5123', 'capture');
    // The officer on the handset; sent by another officer than the one who took the photo; an older tag with no officer.
    await put('OFC001', {}, { 'X-Officer-Number': '6001' });
    await put('OFC002', { sourceScanId: 'ofc-1' }, { 'X-Officer-Number': '6001' });
    await put('OFC003', { sourceScanId: 'ofc-2' });
    await db.query("update plate_tags set officer_number = null where key = 'OFC003'");
    // The sighting's plate was corrected since: it is not this vehicle's. No number typed: the handset's own.
    await put('OFC004', { sourceScanId: 'ofc-1' });
    const tags = (await call('GET', '/api/console/tags', { staff: sup })).json.tags as { key: string; officerNumber: string | null; hasSighting: boolean }[];
    const of = (key: string) => { const x = tags.find((y) => y.key === key)!; return [x.officerNumber, x.hasSighting]; };
    expect(of('OFC001')).toEqual(['6001', false]);
    expect(of('OFC002')).toEqual(['5123', true]);
    expect(of('OFC003')).toEqual(['5123', true]);
    expect(of('OFC004')).toEqual(['4471', false]);
    // A permit added later from the record is its adder's, not the photographer's (review on #207): known
    // only when they sent the tag or took the photo, and only for the permit the scan still holds.
    const later = async (key: string, permit: Record<string, unknown>, sender: string) => {
      await seen(`ofc-${key}`, key, '5123', 'capture');
      await db.query('update scans set data = $2 where id = $1', [`ofc-${key}`, JSON.stringify({ fieldPermit: { permitNo: 'RP1', addedAt: t(9), ...permit } })]);
      await put(key, { kind: 'permit', source: 'manual', where: { council: 'copp' }, permit: { number: 'RP1' }, sourceScanId: `ofc-${key}` }, { 'X-Officer-Number': sender });
      return ((await call('GET', '/api/console/tags', { staff: sup })).json.tags as { key: string; officerNumber: string | null }[]).find((y) => y.key === key)!.officerNumber;
    };
    expect(await later('OFC005', { afterScan: true, officerNumber: '4471' }, '4471')).toBe('4471');
    expect(await later('OFC006', { afterScan: true, officerNumber: '5123' }, '4471')).toBe('5123');
    expect(await later('OFC007', { afterScan: true, officerNumber: '6001' }, '4471')).toBeNull();
    expect(await later('OFC008', { afterScan: true }, '4471')).toBeNull();
    expect(await later('OFC009', { afterScan: true, officerNumber: '4471', addedAt: t(10) }, '4471')).toBeNull();
    expect(await later('OFC010', { officerNumber: '5123' }, '4471')).toBe('5123');
    const page = (await call('GET', '/api/console/scans?page=1&size=50&plate=ofc003', { staff: sup })).json;
    expect([page.total, page.scans.map((x: { id: string }) => x.id)]).toEqual([2, ['ofc-3', 'ofc-2']]);
    // A removal on the handset names them too.
    await call('POST', '/api/tags/OFC001/remove', { body: { reason: 'not_confirmed', at: Date.now() }, headers: { 'X-Officer-Number': '6001' } });
    expect((await call('GET', '/api/console/tags', { staff: sup })).json.tags.find((x: { key: string }) => x.key === 'OFC001')).toMatchObject({ removedBy: 'officer 6001' });
  });

  it('resident-permit tags sync with their place; other kinds keep none (owner direction 30/11/2026)', async () => {
    const tag = { plate: 'PMT001', kind: 'permit', createdAt: t(9), sourceScanId: 'sp1', confirmedDay: '2026-11-30', where: { council: 'copp', rpa: '25', junk: 1 } };
    expect((await call('PUT', '/api/tags/PMT001', { body: tag })).json).toEqual({ key: 'PMT001', removed: false, permits: true, fieldPermits: true });
    expect((await call('PUT', '/api/tags/DIS001', { body: { ...tag, plate: 'DIS001', kind: 'disability' } })).json).toEqual({ key: 'DIS001', removed: false, permits: true, fieldPermits: true });
    expect((await call('PUT', '/api/tags/VIP001', { body: { ...tag, plate: 'VIP001', kind: 'vip' } })).status).toBe(400);
    const tags = (await call('GET', '/api/console/tags', { staff: sup })).json.tags as { key: string; where: unknown }[];
    expect(tags.find((x) => x.key === 'PMT001')).toMatchObject({ kind: 'permit', where: { council: 'copp', rpa: '25' } });
    expect(tags.find((x) => x.key === 'DIS001')?.where).toBeNull();
  });

  it('visitor permit tags go only to handsets that ask for them, and never replace another tag (owner 29/12/2026)', async () => {
    const tag = { plate: 'VST101', kind: 'visitor', createdAt: t(9), sourceScanId: 'sv1', confirmedDay: '2026-11-30', where: { council: 'copp', rpa: '25', street: 'Smith Street' }, permit: { number: 'V1', expires: '2027-01-31' } };
    expect((await call('PUT', '/api/tags/VST101', { body: tag })).json).toMatchObject({ key: 'VST101', removed: false, visitors: true });
    const pull = async (q: string) => (await call('GET', `/api/tags?after=0${q}`)).json.tags as { key: string }[];
    for (const q of ['', '&kinds=px2']) expect((await pull(q)).some((x) => x.key === 'VST101'), q).toBe(false);
    // An old pull's cursor passes the tag once a later one follows it: a fresh pull still brings it.
    await call('PUT', '/api/tags/EMR101', { body: { plate: 'EMR101', kind: 'emergency', createdAt: t(9) } });
    const old = (await call('GET', '/api/tags?after=0&kinds=px2')).json.cursor;
    expect((await call('GET', `/api/tags?after=${old}&kinds=px2,visitor`)).json.tags).toEqual([]);
    expect((await pull('&kinds=px2,visitor')).find((x) => x.key === 'VST101')).toMatchObject({ kind: 'visitor', where: tag.where, permit: tag.permit });
    // A handset that has not heard of the emergency tag: the server keeps it, and sends it back.
    const kept = (await call('PUT', '/api/tags/EMR101', { body: { ...tag, plate: 'EMR101', createdAt: t(10) } })).json;
    expect(kept).toMatchObject({ removed: false, kept: { key: 'EMR101', kind: 'emergency' } });
    expect((await pull('&kinds=px2,visitor')).find((x) => x.key === 'EMR101')).toMatchObject({ kind: 'emergency' });
    await call('PUT', '/api/tags/DIS101', { body: { plate: 'DIS101', kind: 'disability', createdAt: t(9), permit: { expires: '2020-01-31' } } });
    expect((await call('PUT', '/api/tags/DIS101', { body: { ...tag, plate: 'DIS101', createdAt: t(10) } })).json.kept).toBeUndefined();
    expect((await pull('&kinds=px2,visitor')).find((x) => x.key === 'DIS101')).toMatchObject({ kind: 'visitor' });
  });

  it('disability and PX2 permits added on a handset sync with their details (owner direction 09/12/2026)', async () => {
    const px2 = { plate: 'NSWPX2', kind: 'px2', createdAt: t(10), sourceScanId: '', confirmedDay: '', source: 'manual', permit: { number: 'MPS-778812', state: 'nsw', expires: '2027-06-30', junk: 1 } };
    expect((await call('PUT', '/api/tags/NSWPX2', { body: px2 })).json).toEqual({ key: 'NSWPX2', removed: false, permits: true, fieldPermits: true });
    // Details are kept for disability and PX2 permits only; a bad state is dropped, and a date that is
    // not a real one marks the tag (review R04: not to be taken for an undated tag, which applies).
    expect((await call('PUT', '/api/tags/EMR002', { body: { ...px2, plate: 'EMR002', kind: 'emergency' } })).json).toEqual({ key: 'EMR002', removed: false, permits: true, fieldPermits: true });
    expect((await call('PUT', '/api/tags/DIS002', { body: { ...px2, plate: 'DIS002', kind: 'disability', permit: { state: 'ZZ', expires: 'soon' } } })).json).toEqual({ key: 'DIS002', removed: false, permits: true, fieldPermits: true });
    // A handset from before PX2 (no kinds=px2) would read PX2 as a full exemption: it never gets one.
    const legacy = (await call('GET', '/api/tags?after=0')).json.tags as { key: string; kind: string }[];
    expect(legacy.find((x) => x.key === 'NSWPX2')).toBeUndefined();
    expect(legacy.find((x) => x.key === 'DIS002')).toMatchObject({ kind: 'disability' });
    const pulled = (await call('GET', '/api/tags?after=0&kinds=px2')).json.tags as { key: string; kind: string; permit?: unknown; source?: string }[];
    expect(pulled.find((x) => x.key === 'NSWPX2')).toMatchObject({ kind: 'px2', source: 'manual', permit: { number: 'MPS-778812', state: 'NSW', expires: '2027-06-30' } });
    expect(pulled.find((x) => x.key === 'EMR002')).toMatchObject({ kind: 'emergency' });
    expect(pulled.find((x) => x.key === 'EMR002')?.permit).toBeUndefined();
    expect(pulled.find((x) => x.key === 'EMR002')?.source).toBeUndefined();
    expect(pulled.find((x) => x.key === 'DIS002')?.permit).toEqual({ invalidDate: true });
    expect((await call('PUT', '/api/tags/DIS003', { body: { ...px2, plate: 'DIS003', kind: 'disability', permit: { number: 'D1', expires: '2027-02-31' } } })).status).toBe(200);
    expect((await call('PUT', '/api/tags/DIS004', { body: { ...px2, plate: 'DIS004', kind: 'disability', permit: { number: 'D2' } } })).status).toBe(200);
    const again = (await call('GET', '/api/tags?after=0&kinds=px2')).json.tags as { key: string; permit?: unknown }[];
    // Kept as sent beside the mark: a handset before 1.6.7 compares the text.
    expect(again.find((x) => x.key === 'DIS003')?.permit).toEqual({ number: 'D1', expires: '2027-02-31', invalidDate: true });
    expect(again.find((x) => x.key === 'DIS004')?.permit).toEqual({ number: 'D2' });
    const listed = (await call('GET', '/api/console/tags', { staff: sup })).json.tags as { key: string }[];
    expect(listed.find((x) => x.key === 'NSWPX2')).toMatchObject({ kind: 'px2', source: 'manual', permit: { state: 'NSW' } });
  });

  it('delivers an offline tag removal even when its device time predates the previous cursor', async () => {
    const newer = { plate: 'LATE01', kind: 'disability', createdAt: t(8) };
    const offline = { ...newer, plate: 'LATE02' };
    await call('PUT', '/api/tags/LATE01', { body: newer });
    await call('PUT', '/api/tags/LATE02', { body: offline });
    await call('POST', '/api/tags/LATE01/remove', { body: { reason: 'not_confirmed', at: t(10) } });
    const first = await call('GET', '/api/tags/removals?after=0');
    expect(first.json.removals).toContainEqual({ key: 'LATE01', removedAt: t(10) });
    await call('POST', '/api/tags/LATE02/remove', { body: { reason: 'not_confirmed', at: t(9) } });
    const second = await call('GET', `/api/tags/removals?after=${first.json.receiptCursor}`);
    expect(second.json.removals).toEqual([{ key: 'LATE02', removedAt: t(9) }]);
    expect(second.json.receiptCursor).toBeGreaterThan(first.json.receiptCursor);
  });

  it('keeps the newest active tag and its provenance when an older offline removal arrives', async () => {
    const path = '/api/tags/FRESH01';
    await call('PUT', path, { body: { kind: 'disability', createdAt: t(8), sourceScanId: 'old' } });
    await call('PUT', path, { body: { kind: 'emergency', createdAt: t(10), sourceScanId: 'new' } });
    await call('PUT', path, { body: { kind: 'disability', createdAt: t(8), sourceScanId: 'old' } });
    await call('POST', path + '/remove', { body: { reason: 'not_confirmed', at: t(9) } });
    const list = await call('GET', '/api/console/tags', { staff: sup });
    expect(list.json.tags.find((row: { key: string }) => row.key === 'FRESH01')).toMatchObject({
      kind: 'emergency', createdAt: t(10), sourceScanId: 'new', removedAt: null,
    });
  });

  it('a late removal takes only the tag it names, before or after its replacement arrives (review on #207)', async () => {
    const visitor = { kind: 'visitor', createdAt: t(8), sourceScanId: 'v' };
    const emergency = { kind: 'emergency', createdAt: t(9), sourceScanId: 'e' };
    const removal = { reason: 'not_confirmed', at: t(10), tagCreatedAt: t(8) };
    const held = async (key: string) => (await call('GET', '/api/console/tags', { staff: sup })).json.tags.find((row: { key: string }) => row.key === key);
    const cursor = (await call('GET', '/api/tags/removals?after=0')).json.receiptCursor;
    await call('PUT', '/api/tags/RPL001', { body: visitor });
    await call('PUT', '/api/tags/RPL001', { body: emergency });
    await call('POST', '/api/tags/RPL001/remove', { body: removal });
    expect(await held('RPL001')).toMatchObject({ kind: 'emergency', removedAt: null });
    await call('PUT', '/api/tags/RPL002', { body: visitor });
    await call('POST', '/api/tags/RPL002/remove', { body: removal });
    expect(await held('RPL002')).toMatchObject({ kind: 'visitor', removedAt: t(10) });
    expect((await call('PUT', '/api/tags/RPL002', { body: visitor })).json.removed).toBe(true);
    expect((await call('PUT', '/api/tags/RPL002', { body: emergency })).json.removed).toBe(false);
    expect(await held('RPL002')).toMatchObject({ kind: 'emergency', removedAt: null });
    // Other handsets drop only the tag it names.
    expect((await call('GET', `/api/tags/removals?after=${cursor}`)).json.removals).toEqual([{ key: 'RPL001', removedAt: t(8) }, { key: 'RPL002', removedAt: t(8) }]);
  });

  it('retains a removal received before the tag and rejects older uploads', async () => {
    const path = '/api/tags/OFFTAG';
    const before = await call('GET', '/api/tags/removals?after=0');
    const removal = { reason: 'not_confirmed', at: t(9) };
    expect((await call('POST', path + '/remove', { body: removal })).json).toEqual({ key: 'OFFTAG', removed: true });
    await call('POST', path + '/remove', { body: removal });
    const after = await call('GET', `/api/tags/removals?after=${before.json.receiptCursor}`);
    expect(after.json.removals).toEqual([{ key: 'OFFTAG', removedAt: t(9) }]);
    const tag = { kind: 'disability', createdAt: t(8), sourceScanId: 'offline-old' };
    expect((await call('PUT', path, { body: tag })).json).toEqual({ key: 'OFFTAG', removed: true, permits: true, fieldPermits: true });
    expect((await call('PUT', path, { body: { ...tag, createdAt: t(10), sourceScanId: 'on-site-new' } })).json)
      .toEqual({ key: 'OFFTAG', removed: false, permits: true, fieldPermits: true });
    expect((await call('PUT', path, { body: tag })).json).toEqual({ key: 'OFFTAG', removed: true, permits: true, fieldPermits: true });
    const consoleTags = await call('GET', '/api/console/tags', { staff: sup });
    expect(consoleTags.json.tags.find((row: { key: string }) => row.key === 'OFFTAG')).toMatchObject({
      sourceScanId: 'on-site-new', removedAt: null,
    });
  });

  it('rejects OIDC officer mismatches before writing to the signing chain', async () => {
    const { allocation, number } = await nextAllocation(t(8, 24));
    const opts = { council: 'com', now: t(9), oidcOfficer: '4471' };
    const bundle = { keyId: key.keyId, scanId: 's1', allocation };
    await expect(txChanges(db, (q) => acceptBundle(q, bundle, { ...opts, oidcOfficer: '5123' })))
      .rejects.toMatchObject({ code: 'officer_mismatch' });
    const record = buildIssuedRecord({ number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 26)) });
    for (const wrong of [{ ...record, officerNumber: '5123' }, { ...record, handoff: { ...record.handoff, officerNumber: '5123' } }]) {
      const closing = await signStatement(key.privateKey, {
        v: 1, type: 'issue', number, keyId: key.keyId, allocationHash: allocation.hash, recordHash: await sha256Hex(canonical(wrong)),
        timestamp: toLocalIso(t(8, 26)), prevHash: allocation.hash,
      } satisfies IssueStatement);
      await expect(txChanges(db, (q) => acceptBundle(q, { ...bundle, closing, record: wrong }, opts)))
        .rejects.toMatchObject({ code: 'officer_mismatch' });
    }
    expect((await db.query('select 1 from statements where hash = $1', [allocation.hash])).rowCount).toBe(0);
  });

  it('accepts an allocation, then the issue: 702 with the internal classification derived server-side', async () => {
    const { number, allocation } = await nextAllocation(t(8, 24));
    const a = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation } });
    expect(a.json).toEqual({ number, status: 'allocated' });
    commit(allocation);
    // Idempotent re-send.
    expect((await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation } })).json).toEqual({ number, status: 'allocated' });
    const record = buildIssuedRecord({ number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 26)) });
    expect(record.internalVariant).toBe('no_payment');
    const closing = await close(number, allocation.hash, record, t(8, 26));
    const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation, closing, record } });
    expect(res.json).toEqual({ number, status: 'issued' });
    commit(closing);
    const detail = await call('GET', `/api/console/infringements/${number}`, { staff: sup });
    expect(detail.json.infringement).toMatchObject({ status: 'issued', offenceCode: '702', internalVariant: 'no_payment', variantSource: 'derived', plate: 'QXS987' });
    expect(detail.json.statements.map((s: { type: string }) => s.type)).toEqual(['allocation', 'issue']);
  });

  it('four infringement times (owner 15/12/2026): re-derived from the hand-off; records signed under the earlier rule still accepted', async () => {
    const post = (body: Record<string, unknown>) => call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', ...body } });
    const issueWith = async (edit: (r: IssuedRecord) => IssuedRecord) => {
      const { number, allocation } = await nextAllocation(t(8, 24));
      await post({ allocation });
      commit(allocation);
      const record = edit(buildIssuedRecord({ number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 26)) }));
      const closing = await close(number, allocation.hash, record, t(8, 26));
      const res = await post({ allocation, closing, record });
      commit(closing);
      return { number, json: res.json };
    };
    // 702, no payment: time from = first sighting, offence time = the payment check, no time to.
    const ok = await issueWith((r) => r);
    expect(ok.json).toMatchObject({ status: 'issued' });
    const detail = (await call('GET', `/api/console/infringements/${ok.number}`, { staff: sup })).json.infringement;
    expect(Date.parse(detail.timeFrom)).toBe(t(8, 20, 5));
    expect(Date.parse(detail.offenceAt)).toBe(t(8, 21));
    expect(detail.timeTo).toBeNull();
    // Honestly signed but with the wrong times: the number is refused, the chain kept.
    expect((await issueWith((r) => ({ ...r, offenceAt: toLocalIso(t(8, 20, 5)) }))).json).toMatchObject({ status: 'rejected', rejection: { code: 'offence_time' } });
    expect((await issueWith((r) => ({ ...r, timeTo: toLocalIso(t(8, 25)) }))).json).toMatchObject({ status: 'rejected', rejection: { code: 'time_to' } });
    expect((await issueWith((r) => ({ ...r, timeFrom: toLocalIso(t(8, 21)) }))).json).toMatchObject({ status: 'rejected', rejection: { code: 'time_from' } });
    // A record queued on a handset before the change: no offence time, time to entered by the officer.
    const legacy = await issueWith(({ offenceAt: _drop, ...r }) => ({ ...r, timeTo: toLocalIso(t(8, 25)) }));
    expect(legacy.json).toMatchObject({ status: 'issued' });
    const old = (await call('GET', `/api/console/infringements/${legacy.number}`, { staff: sup })).json.infringement;
    expect(old.offenceAt).toBeNull();
    expect(Date.parse(old.timeTo)).toBe(t(8, 25));
    // The earlier rule closes once handsets have updated: a record without an offence time issued
    // after the cut-off is refused (review, 15/12/2026).
    const late = await issueWith(({ offenceAt: _drop, ...r }) => ({ ...r, timeTo: toLocalIso(t(8, 25)), issuedAt: '2027-02-02T08:26:00.000+11:00' }));
    expect(late.json).toMatchObject({ status: 'rejected', rejection: { code: 'offence_time' } });
  });

  it('hand-off contract: issues 1.0, standalone records labelled 1.0, and 1.1; stores the signed record unchanged; rejects an invalid 1.1', async () => {
    const issueWith = async (handoff: InfringementHandoff) => {
      const { number, allocation } = await nextAllocation(t(8, 24));
      commit(allocation);
      const record = buildIssuedRecord({ number, handoff, values: values('702'), issuedAt: toLocalIso(t(8, 26)) });
      const closing = await close(number, allocation.hash, record, t(8, 26));
      const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation, closing, record } });
      commit(closing);
      const stored = (await db.query<{ record: unknown }>('select record from infringements where number = $1', [number])).rows[0]?.record;
      const issued = (await db.query<{ data: { handoffContract?: string } | null }>("select data from infringement_events where number = $1 and action = 'issued'", [number])).rows[0]?.data;
      return { res: res.json, signedHash: (closing.statement as IssueStatement).recordHash, storedHash: stored ? await sha256Hex(canonical(stored)) : null, profile: issued?.handoffContract, body: { keyId: key.keyId, scanId: 's1', allocation, closing, record } };
    };
    const positionCheck = { samePosition: true, at: toLocalIso(t(8, 22)) };
    const embedded = handoff702();
    expect(embedded.schemaVersion).toBe('1.0');
    const cases: [string, InfringementHandoff][] = [
      ['1.0', embedded],
      // Signed before the versions were split: 1.1 fields under the 1.0 label. Never relabelled.
      ['1.0-standalone', { ...handoff702(), sighting: { ...(handoff702().sighting as object), positionCheck } }],
      ['1.1', { ...handoff702(), schemaVersion: '1.1', sighting: { ...(handoff702().sighting as object), positionCheck } }],
    ];
    for (const [profile, h] of cases) {
      const out = await issueWith(h);
      expect(out.res, profile).toMatchObject({ status: 'issued' });
      expect(out.profile, profile).toBe(profile);
      expect(out.storedHash, profile).toBe(out.signedHash);
    }
    const bad = await issueWith({ ...handoff702(), schemaVersion: '1.1', sighting: { ...(handoff702().sighting as object), unexpected: true } });
    expect(bad.res).toMatchObject({ status: 'rejected', rejection: { code: 'invalid_handoff' } });
    expect(bad.storedHash).toBe(bad.signedHash);
    // Resending the same signed bundle gives the same answer; the chain is not moved twice.
    expect((await call('POST', '/api/infringements/statements', { body: bad.body })).json).toMatchObject({ status: 'rejected', rejection: { code: 'invalid_handoff' } });

    // Security review of #152, finding 1: "moved" validates against the schema, but is refused.
    for (const label of ['1.1', '1.0'] as const) {
      const moved = await issueWith({ ...handoff702(), schemaVersion: label, sighting: { ...(handoff702().sighting as object), positionCheck: { samePosition: false, at: toLocalIso(t(8, 22)) } } } as InfringementHandoff);
      expect(moved.res, label).toMatchObject({ status: 'rejected', rejection: { code: 'position_check' } });
      expect(moved.storedHash, label).toBe(moved.signedHash);
    }

    // Statements chained after the refusals are still accepted.
    const after = await issueWith({ ...handoff702(), schemaVersion: '1.1', sighting: { ...(handoff702().sighting as object), positionCheck } });
    expect(after.res).toMatchObject({ status: 'issued' });
    expect(after.profile).toBe('1.1');

    // Owner decision 13/12/2026: a 1.1 overstay (701) must carry the position check; a standalone
    // record labelled 1.0 may omit it (bundle path).
    const obs701 = newObservation({ id: 'o701', list, plate: 'QXS987', scanId: 's1', at: t(8, 20, 5), instance: { restriction: list.restrictions[0]!, start: t(7), end: t(22) } });
    const offer701 = offenceFor(obs701, t(10, 40))!;
    expect(offer701.code).toBe('701');
    const overstay = scan('s701', t(10, 40), { observationId: 'o701', outcome: 'overstay', positionCheck: { answer: 'same', at: t(10, 41) } });
    const h701 = buildHandoff({ handoffId: crypto.randomUUID(), list, observation: obs701, scan: overstay, firstScan: first, offer: offer701, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(10, 42) } });
    expect(h701.schemaVersion).toBe('1.1');
    expect((h701.sighting as { positionCheck?: unknown }).positionCheck).toBeDefined();
    const withoutCheck = (schemaVersion: string) => {
      const { positionCheck: _omit, ...sighting } = h701.sighting as Record<string, unknown>;
      return { ...h701, schemaVersion, sighting } as unknown as InfringementHandoff;
    };
    const issue701 = async (handoff: InfringementHandoff) => {
      const { number, allocation } = await nextAllocation(t(10, 43));
      commit(allocation);
      const record = buildIssuedRecord({ number, handoff, values: values('701'), issuedAt: toLocalIso(t(10, 45)) });
      const closing = await close(number, allocation.hash, record, t(10, 45));
      const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's701', allocation, closing, record } });
      commit(closing);
      const stored = (await db.query<{ record: unknown }>('select record from infringements where number = $1', [number])).rows[0]?.record;
      return { res: res.json, sameRecord: stored ? (await sha256Hex(canonical(stored))) === (closing.statement as IssueStatement).recordHash : false };
    };
    expect((await issue701(h701)).res).toMatchObject({ status: 'issued' });
    const missing = await issue701(withoutCheck('1.1'));
    expect(missing.res).toMatchObject({ status: 'rejected', rejection: { code: 'position_check' } });
    expect(missing.sameRecord).toBe(true);
    expect((await issue701(withoutCheck('1.0'))).res).toMatchObject({ status: 'issued' });
  });

  it('728 under hand-off contract 1.2 (owner 15/12/2026): issued and stored; refused under 1.1 or as another code', async () => {
    const zone: PermitZoneList = {
      type: 'permit_zone', id: 'pz-7', name: 'Smith St PZ', notes: '', createdAt: 0, updatedAt: 0,
      segment: { street: 'Smith Street', fromStreet: 'A St', toStreet: 'B St', side: 'north', suburb: 'Fitzroy' }, councilCode: 'com', rpa: '7',
    };
    const pz = scan('s728', t(8, 30), { listId: zone.id, observationId: null, outcome: 'permit_unconfirmed' });
    const h728 = buildPermitZoneHandoff({ handoffId: crypto.randomUUID(), list: zone, zone: { councilCode: 'com', rpa: '7' }, scan: pz, permitsOnRecord: 0, checkedAt: t(8, 31), officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(8, 32) } });
    expect(h728.schemaVersion).toBe('1.2');
    const issue = async (handoff: InfringementHandoff, code: '701' | '702' | '728') => {
      const { number, allocation } = await nextAllocation(t(8, 33));
      commit(allocation);
      const record = buildIssuedRecord({ number, handoff, values: { ...values('701'), offenceCode: code }, issuedAt: toLocalIso(t(8, 34)) });
      const closing = await close(number, allocation.hash, record, t(8, 34));
      const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's728', allocation, closing, record } });
      commit(closing);
      return { number, res: res.json };
    };
    const ok = await issue(h728, '728');
    expect(ok.res).toMatchObject({ status: 'issued' });
    const row = (await db.query<{ offence_code: string; internal_variant: string | null; time_from: Date; time_to: Date | null; offence_at: Date }>('select offence_code, internal_variant, time_from, time_to, offence_at from infringements where number = $1', [ok.number])).rows[0]!;
    expect(row).toMatchObject({ offence_code: '728', internal_variant: null, time_to: null });
    expect(row.offence_at.getTime()).toBe(t(8, 30));
    expect(row.time_from.getTime()).toBe(t(8, 30));
    const profile = (await db.query<{ data: { handoffContract?: string } }>("select data from infringement_events where number = $1 and action = 'issued'", [ok.number])).rows[0]?.data.handoffContract;
    expect(profile).toBe('1.2');
    expect((await issue({ ...h728, schemaVersion: '1.1' } as InfringementHandoff, '728')).res).toMatchObject({ status: 'rejected', rejection: { code: 'invalid_handoff' } });
    // A 728 cannot become a timing offence (a 701 also lacks the overstay position check)...
    expect((await issue(h728, '702')).res).toMatchObject({ status: 'rejected', rejection: { code: 'offence_decision' } });
    expect((await issue(h728, '701')).res).toMatchObject({ status: 'rejected', rejection: { code: 'position_check' } });
    // ...and a 701 / 702 hand-off cannot be issued as 728.
    expect((await issue(handoff702(), '728')).res).toMatchObject({ status: 'rejected', rejection: { code: 'invalid' } });
  });

  it('621 under hand-off contract 1.3 (owner 27/12/2026): issued from 5 minutes, refused earlier, under 1.2, without the position check or as another code', async () => {
    const np = timed({ id: list.id, restrictions: [], untimedControls: [{ control: 'no_parking', label: 'No Parking', days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startTime: '00:00', endTime: '24:00', description: '', extent: 'whole' }] });
    const instance = restrictionInForce(np, t(9, 0))!;
    const o621 = newObservation({ id: 'o621', list: np, plate: 'QXS987', scanId: 's621a', at: t(9, 0), instance });
    const firstScan = scan('s621a', t(9, 0), { observationId: 'o621' });
    const handoffAt = (m: number) => {
      const again = scan('s621', t(9, m), { observationId: 'o621', outcome: 'overstay', positionCheck: { answer: 'same', at: t(9, m) } });
      const offer = offenceFor(o621, t(9, m)) ?? offenceFor(o621, t(9, 3))!;
      return buildHandoff({ handoffId: crypto.randomUUID(), list: np, observation: o621, scan: again, firstScan, offer, officerNumber: '4471', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(9, m) } });
    };
    const issue = async (handoff: InfringementHandoff, code: '701' | '702' | '621', at: number) => {
      const { number, allocation } = await nextAllocation(t(9, 3));
      commit(allocation);
      const record = buildIssuedRecord({ number, handoff, values: { ...values('701'), offenceCode: code }, issuedAt: toLocalIso(at) });
      const closing = await close(number, allocation.hash, record, at);
      const res = await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's621', allocation, closing, record } });
      commit(closing);
      return { number, res: res.json };
    };
    const h = handoffAt(3);
    expect(h).toMatchObject({ schemaVersion: '1.3', offence: { suggestedCode: '621', basis: 'no_parking', limitMinutes: 2 } });
    expect((await issue(h, '621', t(9, 4, 59))).res).toMatchObject({ status: 'rejected', rejection: { code: 'too_early' } });
    // Not seen again after the 2 minutes: refused however late it is finalised.
    expect((await issue(handoffAt(1), '621', t(9, 8))).res).toMatchObject({ status: 'rejected', rejection: { code: 'too_early' } });
    const { positionCheck: _p, ...sighting } = h.sighting as Record<string, unknown>;
    expect((await issue({ ...h, sighting } as InfringementHandoff, '621', t(9, 6))).res).toMatchObject({ status: 'rejected', rejection: { code: 'position_check' } });
    expect((await issue({ ...h, schemaVersion: '1.2' } as InfringementHandoff, '621', t(9, 6))).res).toMatchObject({ status: 'rejected', rejection: { code: 'invalid_handoff' } });
    expect((await issue(h, '701', t(9, 6))).res).toMatchObject({ status: 'rejected' });
    const ok = await issue(h, '621', t(9, 5));
    expect(ok.res).toMatchObject({ status: 'issued' });
    const row = (await db.query<{ offence_code: string; time_from: Date; offence_at: Date; time_to: Date | null }>('select offence_code, time_from, offence_at, time_to from infringements where number = $1', [ok.number])).rows[0]!;
    expect([row.offence_code, row.time_from.getTime(), row.offence_at.getTime(), row.time_to]).toEqual(['621', t(9, 0), t(9, 2), null]);
  });

  it('permits added at the vehicle keep their details; a permit-displayed tag from a dismissal keeps none (owner 15/12/2026)', async () => {
    const field = { plate: 'FLD001', kind: 'permit', createdAt: t(9), sourceScanId: 's1', confirmedDay: '', source: 'manual', where: { council: 'com', rpa: '7' },
      permit: { number: 'RPA-2026-0789', expires: '2027-03-31', validFrom: '2026-04-01', types: ['RPA', 'ZZ'], junk: 1 } };
    expect((await call('PUT', '/api/tags/FLD001', { body: field })).json).toEqual({ key: 'FLD001', removed: false, permits: true, fieldPermits: true });
    expect((await call('PUT', '/api/tags/PMT009', { body: { ...field, plate: 'PMT009', source: undefined } })).status).toBe(200);
    const pulled = (await call('GET', '/api/tags?after=0&kinds=px2')).json.tags as { key: string; permit?: unknown; source?: string; where?: unknown }[];
    expect(pulled.find((x) => x.key === 'FLD001')).toMatchObject({ kind: 'permit', source: 'manual', where: { council: 'com', rpa: '7' }, permit: { number: 'RPA-2026-0789', expires: '2027-03-31', validFrom: '2026-04-01', types: ['RPA'] } });
    expect(pulled.find((x) => x.key === 'PMT009')?.permit).toBeUndefined();
    expect(pulled.find((x) => x.key === 'PMT009')?.source).toBeUndefined();
    const listed = (await call('GET', '/api/console/tags', { staff: sup })).json.tags as { key: string }[];
    expect(listed.find((x) => x.key === 'FLD001')).toMatchObject({ kind: 'permit', source: 'manual', permit: { number: 'RPA-2026-0789' } });
  });

  it('refuses a chain break and a tampered record outright; a skipped sequence or a chosen 702 variant rejects the number but keeps the chain', async () => {
    const post = (body: Record<string, unknown>) => call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', ...body } });
    const forked = await nextAllocation(t(8, 30), { prev: GENESIS_HASH });
    expect((await post({ allocation: forked.allocation })).json).toMatchObject({ error: 'chain_break' });
    // Authentic and chained, but out of sequence: the number is refused, the statement kept in the chain.
    const skipped = await nextAllocation(t(8, 30), { sequence: seq + 2 });
    expect((await post({ allocation: skipped.allocation })).json).toMatchObject({ number: skipped.number, status: 'rejected', rejection: { code: 'sequence' } });
    prevHash = skipped.allocation.hash; // the pool did not move

    const { number, allocation } = await nextAllocation(t(8, 30));
    expect((await post({ allocation })).status).toBe(200);
    commit(allocation);
    const record = buildIssuedRecord({ number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 31)) });
    const closing = await close(number, allocation.hash, record, t(8, 31));
    // A record that is not the signed one: refused outright (the handset resends what it holds).
    expect((await post({ allocation, closing, record: { ...record, notes: 'changed after signing' } })).json).toMatchObject({ error: 'record_hash' });
    expect((await post({ allocation, closing, record })).json).toEqual({ number, status: 'issued' });
    commit(closing);

    // A client that "chooses" 702e: honestly signed, but the server re-derives and refuses the number.
    const n2 = await nextAllocation(t(8, 32));
    await post({ allocation: n2.allocation });
    commit(n2.allocation);
    const chosen = { ...buildIssuedRecord({ number: n2.number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 33)) }), internalVariant: 'expired_session' as const };
    const c2 = await close(n2.number, n2.allocation.hash, chosen, t(8, 33));
    expect((await post({ allocation: n2.allocation, closing: c2, record: chosen })).json).toMatchObject({ number: n2.number, status: 'rejected', rejection: { code: 'variant' } });
    commit(c2);
    expect((await call('GET', `/api/console/infringements/${n2.number}`, { staff: sup })).json.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'variant' } });

    // Later statements, chained onto the refused ones, are still accepted.
    const n3 = await nextAllocation(t(8, 34));
    expect((await post({ allocation: n3.allocation })).json).toEqual({ number: n3.number, status: 'allocated' });
    commit(n3.allocation);
    const c3 = await close(n3.number, n3.allocation.hash, null, t(8, 34));
    expect((await post({ allocation: n3.allocation, closing: c3 })).json).toEqual({ number: n3.number, status: 'cancelled' });
    commit(c3);
  });

  it('a cancelled number is consumed', async () => {
    const { number, allocation } = await nextAllocation(t(8, 40));
    commit(allocation);
    const closing = await close(number, allocation.hash, null, t(8, 41));
    expect((await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation, closing } })).json).toEqual({ number, status: 'cancelled' });
    commit(closing);
  });

  it("a device can neither re-send nor close another device's accepted allocation", async () => {
    const keyB = await newHandset();
    const asB = { device: false, headers: { 'X-Device-Key': keyB.keyId } };
    await call('POST', '/api/devices/register', { ...asB, body: { publicJwk: keyB.publicJwk, label: 'second handset', officerNumber: '5123' } });
    await call('POST', `/api/console/devices/${keyB.keyId}/decision`, { staff: sup, body: { approve: true } });
    const { number, allocation } = await nextAllocation(t(8, 50)); // device A's open number
    expect((await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation } })).status).toBe(200);
    commit(allocation);
    // Device B signs a cancel for A's number with its own key, onto its own (empty) chain.
    const st: IssueStatement = { v: 1, type: 'cancel', number, keyId: keyB.keyId, allocationHash: allocation.hash, timestamp: toLocalIso(t(8, 51)), prevHash: GENESIS_HASH };
    const forged = await signStatement(keyB.privateKey, st);
    const res = await call('POST', '/api/infringements/statements', { ...asB, body: { keyId: keyB.keyId, scanId: 's1', allocation, closing: forged } });
    expect(res).toMatchObject({ status: 403, json: { error: 'key_mismatch' } });
    expect((await call('GET', `/api/console/infringements/${number}`, { staff: sup })).json.infringement.status).toBe('allocated');
    // Device A still closes its own number.
    const own = await close(number, allocation.hash, null, t(8, 51));
    expect((await call('POST', '/api/infringements/statements', { body: { keyId: key.keyId, scanId: 's1', allocation, closing: own } })).json).toEqual({ number, status: 'cancelled' });
    commit(own);
  });

  it("a device cannot void another device's infringement by reissuing it", async () => {
    const original = await issue702(); // device A
    const keyC = await newHandset();
    const asC = { device: false, headers: { 'X-Device-Key': keyC.keyId } };
    await call('POST', '/api/devices/register', { ...asC, body: { publicJwk: keyC.publicJwk, label: 'other handset', officerNumber: '7777' } });
    await call('POST', `/api/console/devices/${keyC.keyId}/decision`, { staff: sup, body: { approve: true } });
    const alloc = await allocate({ privateKey: keyC.privateKey, keyId: keyC.keyId, council: 'com', officer: '7777', sequence: 1, prevHash: GENESIS_HASH, now: t(8, 24), timestamp: toLocalIso(t(8, 24)) });
    const record = buildIssuedRecord({ number: alloc.number, handoff: handoff702(), values: values('702'), issuedAt: toLocalIso(t(8, 26)), reissueOf: original, reissueReason: 'officer_error' });
    const st: IssueStatement = { v: 1, type: 'issue', number: alloc.number, keyId: keyC.keyId, allocationHash: alloc.allocation.hash, recordHash: await sha256Hex(canonical(record)), timestamp: toLocalIso(t(8, 26)), prevHash: alloc.allocation.hash };
    const closing = await signStatement(keyC.privateKey, st);
    const res = await call('POST', '/api/infringements/statements', { ...asC, body: { keyId: keyC.keyId, scanId: 's1', allocation: alloc.allocation, closing, record } });
    expect(res.json).toMatchObject({ number: alloc.number, status: 'rejected', rejection: { code: 'reissue' } });
    expect((await call('GET', `/api/console/infringements/${original}`, { staff: sup })).json.infringement.status).toBe('issued');
  });

  it('void without reissue: requested on the device, rejected then approved by a supervisor; device sees each change', async () => {
    const number = await issue702();
    const before = (await call('GET', '/api/updates?since=0')).json.cursor as number;
    expect((await call('POST', `/api/infringements/${number}/void-request`, { body: { reason: 'permit_displayed', note: 'RPA 7 permit on dash', officerNumber: '4471' } })).json).toEqual({ status: 'void_requested' });
    expect((await call('POST', `/api/console/infringements/${number}/void-decision`, { staff: 'D1', body: { approve: true } })).status).toBe(403);
    expect((await call('POST', `/api/console/infringements/${number}/void-decision`, { staff: sup, body: { approve: false, note: 'No permit in photos' } })).json).toEqual({ status: 'issued' });
    await call('POST', `/api/infringements/${number}/void-request`, { body: { reason: 'permit_displayed', officerNumber: '4471' } });
    expect((await call('POST', `/api/console/infringements/${number}/void-decision`, { staff: sup, body: { approve: true } })).json).toEqual({ status: 'voided' });
    const u = await call('GET', `/api/updates?since=${before}`);
    expect(u.json.infringements.find((x: { number: string }) => x.number === number)).toMatchObject({ status: 'voided', scanId: 's1', voidRequest: { decision: 'approved', decidedBy: 'Sgt Lee' } });
  });

  it('void with reissue needs no approval: the original is voided when the reissue is accepted', async () => {
    const original = await issue702();
    const replacement = await issue702({ reissueOf: original });
    const o = await call('GET', `/api/console/infringements/${original}`, { staff: sup });
    expect(o.json.infringement).toMatchObject({ status: 'voided', reissuedBy: replacement });
    expect(o.json.events.map((e: { action: string }) => e.action)).toContain('voided_by_reissue');
    expect((await call('GET', `/api/console/infringements/${replacement}`, { staff: sup })).json.infringement).toMatchObject({ status: 'issued', reissueOf: original });
  });

  it('evidence amendments (owner 15/12/2026): signed, chained per number, at least three photos kept, removed photos marked not dropped', async () => {
    const number = await issue702();
    const record = (await db.query<{ record: IssuedRecord }>('select record from infringements where number = $1', [number])).rows[0]!.record;
    const issueHash = (await db.query<{ hash: string }>("select hash from statements where number = $1 and type = 'issue'", [number])).rows[0]!.hash;
    let prev = issueHash;
    const sign = async (change: AmendmentChange, opts: { prev?: string; tamper?: (a: Amendment) => Amendment } = {}) => {
      const amendment = { ...change, id: crypto.randomUUID(), number, officerNumber: '4471', at: toLocalIso(t(8, 40)) } as Amendment;
      const statement: AmendStatement = { v: 1, type: 'amend', number, keyId: key.keyId, amendmentHash: await sha256Hex(canonical(amendment)), timestamp: toLocalIso(t(8, 40)), prevHash: opts.prev ?? prev };
      return { amendment: opts.tamper ? opts.tamper(amendment) : amendment, signed: await signStatement(key.privateKey, statement) };
    };
    const send = (body: unknown) => call('POST', `/api/infringements/${number}/amendments`, { body });

    const note = await sign({ kind: 'note', text: 'Driver said the meter was broken; it was working when tested.' });
    const r1 = await send(note);
    expect(r1.json).toMatchObject({ seq: 1, status: 'accepted' });
    expect((await send(note)).json).toEqual(r1.json); // a re-send gets the same answer
    prev = note.signed.hash;

    // Signed then changed, or chained onto the wrong statement: refused outright, not in the chain.
    expect((await send(await sign({ kind: 'note', text: 'x' }, { tamper: (a) => ({ ...a, text: 'y' }) as Amendment }))).json.error).toBe('amendment_hash');
    expect((await send(await sign({ kind: 'note', text: 'x' }, { prev: issueHash }))).status).toBe(409);

    // The record's own photos (scan evidence, the issue was made with an override) are all that is kept: removal refused, but chained.
    const kept = issuedPhotos(record);
    expect(kept.length).toBeLessThanOrEqual(3);
    const removeFirst = await sign({ kind: 'photo_removed', photoId: kept[0]!.id, reason: 'Blurred' });
    expect((await send(removeFirst)).json).toMatchObject({ seq: 2, status: 'refused', refusal: expect.stringMatching(/At least 3/) });
    prev = removeFirst.signed.hash;

    // Add photos until there are four, then remove one.
    const bytes = (n: number) => Buffer.from(`photo-${n}-${number}`);
    for (let n = kept.length; n < 4; n++) {
      const b = bytes(n);
      const photo = { id: `later-${n}`, role: 'vehicle' as const, capturedAt: toLocalIso(t(8, 41)), sha256: createHash('sha256').update(b).digest('hex'), source: 'camera' as const, mime: 'image/jpeg', bytes: b.length };
      const add = await sign({ kind: 'photo_added', photo });
      expect((await send(add)).json.status).toBe('accepted');
      prev = add.signed.hash;
      const up = await call('PUT', `/api/infringements/${number}/photos/${photo.id}`, { raw: b, headers: { 'Content-Type': 'image/jpeg', 'X-Content-SHA256': photo.sha256 } });
      expect(up.status, JSON.stringify(up.json)).toBe(200);
    }
    const remove = await sign({ kind: 'photo_removed', photoId: kept[0]!.id, reason: 'Blurred' });
    expect((await send(remove)).json.status).toBe('accepted');

    const detail = (await call('GET', `/api/console/infringements/${number}`, { staff: sup })).json;
    expect(detail.notesAfterIssue).toEqual([expect.objectContaining({ by: '4471', text: expect.stringMatching(/meter was broken/) })]);
    expect(detail.amendments.map((a: { kind: string; refusal: string | null }) => [a.kind, !!a.refusal])).toEqual([['note', false], ['photo_removed', true], ...Array(4 - kept.length).fill(['photo_added', false]), ['photo_removed', false]]);
    const removedRow = [...detail.evidence, ...detail.photos].find((p: { removed: unknown }) => p.removed);
    expect(removedRow.removed).toMatchObject({ by: '4471', reason: 'Blurred' });
    expect(detail.photos.filter((p: { addedAfterIssue?: boolean; uploaded: boolean }) => p.addedAfterIssue && p.uploaded)).toHaveLength(4 - kept.length);
    expect(detail.events.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['note_added', 'photo_removed_refused', 'photo_added', 'photo_removed']));

    const pdf = await fetch(`${base}/api/console/infringements/${number}/package.pdf`, { headers: { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': sup } });
    expect(pdf.status).toBe(200);

    // A voided number takes no more changes (the reissue replaces it); still chained, refused.
    await issue702({ reissueOf: number });
    expect((await send(await sign({ kind: 'note', text: 'late' }, { prev: remove.signed.hash }))).json).toMatchObject({ status: 'refused', refusal: expect.stringMatching(/voided/) });
  });

  /** The council infringement system's payment event (outside PlateWatch): status paid, under the change lock. */
  const paidOutside = (number: string) => txChanges(db, (q) => q.query("update infringements set status = 'paid', paid_at = now(), updated_at = now(), change_no = nextval('change_seq') where number = $1 and status = 'issued'", [number]));

  it('review R08: a simulated payment is refused for an operational notice on a live server', async () => {
    const number = await issue702();
    const res = await call('POST', `/api/console/infringements/${number}/payment`, { staff: 'CL1' });
    expect(res.status).toBe(409);
    expect(res.json.error).toBe('case_class');
    const d = (await call('GET', `/api/console/infringements/${number}`, { staff: sup })).json;
    expect(d.infringement).toMatchObject({ status: 'issued', caseClass: 'operational' });
  });

  it('review R07: notices from before classes take the mode the server starts in, once, audited', async () => {
    const a = await issue702();
    const b = await issue702();
    await db.query("update infringements set case_class = 'legacy' where number = any($1)", [[a, b]]);
    expect((await call('GET', `/api/console/infringements/${a}`, { staff: sup })).json.infringement.caseClass).toBe('legacy');
    const decision = async () => (await db.query("select data from audit_log where action = 'legacy_notices_classified' order by id desc limit 1")).rows[0]?.data;
    await db.query("delete from audit_log where action = 'legacy_notices_classified'");
    // First start after the migration on a test server: left for staff, and a later live start does not class them.
    expect(await classifyLegacyNotices(db, true)).toBe(0);
    expect(await decision()).toEqual({ to: 'legacy', count: 2, testServer: true });
    expect(await classifyLegacyNotices(db, false)).toBe(0);
    expect((await call('GET', `/api/console/infringements/${b}`, { staff: sup })).json.infringement.caseClass).toBe('legacy');
    // A supervisor classes one after checking it: with a reason, once, audited.
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'operational' } })).status).toBe(422);
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'operational', reason: 'Checked: issued on patrol' } })).json).toEqual({ caseClass: 'operational' });
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'unknown', reason: 'again' } })).status).toBe(409);
    expect((await db.query("select data from audit_log where action = 'case_classified' and entity_id = $1", [b])).rows[0]!.data).toEqual({ from: 'legacy', to: 'operational', reason: 'Checked: issued on patrol' });
    // On a live server an unknown notice (an older instance's issue during a rolling deploy) may be classed operational.
    await db.query("update infringements set case_class = 'unknown' where number = $1", [b]);
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'unknown', reason: 'x' } })).status).toBe(409);
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'operational', reason: 'Checked' } })).json).toEqual({ caseClass: 'operational' });
    // Review round 13: not one a supervisor classed unknown, nor one issued on a test server.
    await db.query("update infringements set case_class = 'legacy' where number = $1", [b]);
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'unknown', reason: 'Cannot tell' } })).json).toEqual({ caseClass: 'unknown' });
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'operational', reason: 'Override' } })).status).toBe(409);
    await db.query("delete from infringement_events where number = $1 and action = 'case_classified'", [b]);
    await db.query("insert into infringement_events (number, actor, actor_role, action, from_status, to_status, data) values ($1, '4471', 'officer', 'issued', 'allocated', 'issued', $2)", [b, JSON.stringify({ testServer: true })]);
    expect((await call('POST', `/api/console/infringements/${b}/case-class`, { staff: sup, body: { caseClass: 'operational', reason: 'Override' } })).status).toBe(409);
    await db.query("delete from infringement_events where number = $1 and action = 'issued' and data->>'testServer' = 'true'", [b]);
    await db.query("update infringements set case_class = 'legacy' where number = $1", [b]);
    // First start live: operational, once.
    await db.query("delete from audit_log where action = 'legacy_notices_classified'");
    expect(await classifyLegacyNotices(db, false)).toBe(2);
    expect(await classifyLegacyNotices(db, false)).toBe(0);
    expect((await call('GET', `/api/console/infringements/${a}`, { staff: sup })).json.infringement.caseClass).toBe('operational');
    expect(await decision()).toEqual({ to: 'operational', count: 2, testServer: false });
  });

  it('review R07: a test notice cannot void a real one by reissuing it', async () => {
    const original = await issue702();
    const reissue = await issue702({ reissueOf: original, test: true });
    const d = (await call('GET', `/api/console/infringements/${reissue}`, { staff: sup })).json;
    expect(d.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
    expect((await call('GET', `/api/console/infringements/${original}`, { staff: sup })).json.infringement).toMatchObject({ status: 'issued', caseClass: 'operational' });
    // From before classes: a test reissue is refused (a supervisor classes it first); a live operational one replaces it.
    await db.query("update infringements set case_class = 'legacy' where number = $1", [original]);
    const testReissue = await issue702({ reissueOf: original, test: true });
    expect((await call('GET', `/api/console/infringements/${testReissue}`, { staff: sup })).json.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
    const liveReissue = await issue702({ reissueOf: original });
    expect((await call('GET', `/api/console/infringements/${liveReissue}`, { staff: sup })).json.infringement).toMatchObject({ status: 'issued', caseClass: 'operational' });
    expect((await call('GET', `/api/console/infringements/${original}`, { staff: sup })).json.infringement.status).toBe('voided');
    // Review round 15: an unknown notice nothing decided (an older instance issued it) is replaced like a legacy one;
    // one a supervisor classed unknown is not.
    const undecided = await issue702();
    await db.query("update infringements set case_class = 'unknown' where number = $1", [undecided]);
    const r1 = await issue702({ reissueOf: undecided });
    expect((await call('GET', `/api/console/infringements/${r1}`, { staff: sup })).json.infringement).toMatchObject({ status: 'issued', caseClass: 'operational' });
    const decidedNo = await issue702();
    await db.query("update infringements set case_class = 'legacy' where number = $1", [decidedNo]);
    await call('POST', `/api/console/infringements/${decidedNo}/case-class`, { staff: sup, body: { caseClass: 'unknown', reason: 'Cannot tell' } });
    const r2 = await issue702({ reissueOf: decidedNo });
    expect((await call('GET', `/api/console/infringements/${r2}`, { staff: sup })).json.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
    // Review round 18: nor one signed as a test (an older instance left it unknown).
    const signed = await issue702({ test: true });
    await db.query("update infringements set case_class = 'unknown' where number = $1", [signed]);
    const r3 = await issue702({ reissueOf: signed });
    expect((await call('GET', `/api/console/infringements/${r3}`, { staff: sup })).json.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
    expect((await call('POST', `/api/console/infringements/${signed}/case-class`, { staff: sup, body: { caseClass: 'operational', reason: 'x' } })).status).toBe(409);
    await db.query("update infringements set status = 'voided', case_class = 'test' where number = $1", [signed]);
  });

  it('review round 15: after the first live pass, what older instances write in a rolling deploy is classed too', async () => {
    const legacy = await issue702();
    const unknown = await issue702();
    const decided = await issue702();
    // The first pass ran live (earlier tests); older instances then wrote these.
    await db.query("delete from audit_log where action in ('legacy_notices_classified', 'case_class_test_mode')");
    await db.query("insert into audit_log (actor, role, action, entity, entity_id, data) values ('system', 'system', 'legacy_notices_classified', 'infringements', 'case_class', $1)", [JSON.stringify({ to: 'operational', count: 0, testServer: false })]);
    await db.query("update infringements set case_class = 'legacy' where number = $1", [legacy]);
    await db.query("update infringements set case_class = 'unknown' where number = any($1)", [[unknown, decided]]);
    await db.query("insert into infringement_events (number, actor, actor_role, action, data) values ($1, 'S1', 'supervisor', 'case_classified', $2)", [decided, JSON.stringify({ from: 'legacy', to: 'unknown' })]);
    // The next class-filtered action (the posting queue) classes the first two, audited.
    expect((await call('GET', '/api/console/posting-queue', { staff: sup })).status).toBe(200);
    const cls = async (n: string) => (await call('GET', `/api/console/infringements/${n}`, { staff: sup })).json.infringement.caseClass;
    expect([await cls(legacy), await cls(unknown), await cls(decided)]).toEqual(['operational', 'operational', 'unknown']);
    // (Other tests' unclassed notices in this database are counted too.)
    const late = (await db.query("select data from audit_log where action = 'late_notices_classified' order by id desc limit 1")).rows[0]!.data;
    expect(late).toMatchObject({ to: 'operational' });
    expect(late.count).toBeGreaterThanOrEqual(2);
    // Review round 16: a notice signed as a test that an older instance accepted is a test notice, never operational.
    const signedTest = await issue702({ test: true });
    await db.query("update infringements set case_class = 'legacy' where number = $1", [signedTest]);
    await call('GET', '/api/console/summary', { staff: sup });
    expect(await cls(signedTest)).toBe('test');
    await db.query("update infringements set status = 'voided' where number = $1", [signedTest]); // out of later tests' counts
    // The public look-up classes too: a rolling-deploy notice is payable online without a console open.
    const rolling = await issue702();
    await db.query("update infringements set case_class = 'legacy' where number = $1", [rolling]);
    const seen = await fetch(`${base}/api/public/com/notices/${rolling}/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.40' }, body: JSON.stringify({ plate: 'QXS987' }) });
    expect(await seen.json()).toMatchObject({ payOnline: true });
    // Review round 18: once the deployment has run in test issue mode, what looks like a rolling-deploy notice may be a test-mode one: left.
    await classifyLegacyNotices(db, true);
    await db.query("update infringements set case_class = 'legacy' where number = $1", [legacy]);
    expect(await classifyLegacyNotices(db, false)).toBe(0);
    expect(await cls(legacy)).toBe('legacy');
    await db.query("delete from audit_log where action = 'case_class_test_mode'");
    // A server classed first as a test server leaves them.
    await db.query("update audit_log set data = $1 where action = 'legacy_notices_classified'", [JSON.stringify({ to: 'legacy', count: 0, testServer: true })]);
    await db.query("update infringements set case_class = 'legacy' where number = $1", [legacy]);
    expect(await classifyLegacyNotices(db, false)).toBe(0);
    expect(await cls(legacy)).toBe('legacy');
    await db.query("update infringements set case_class = 'operational' where number = $1", [legacy]);
  });

  it('review R06: a scan keeps the officer who captured it, apart from the officer who uploaded it', async () => {
    const strip = (x: ScanRecord) => { const { image: _i, thumb: _t, ...rest } = x; return rest; };
    const captured = scan('sR06a', t(8, 10), { observationId: null, meta: { ...scan('x', t(8, 10)).meta, officerNumber: '5123' } });
    // Before 1.6.7 the handset sent whoever was signed in at send time, outside the capture metadata.
    const legacy = { ...strip(scan('sR06b', t(8, 11), { observationId: null })), officerNumber: '5123' };
    // Captured on an older version, sent by 1.6.7: no capture officer, sent as empty in the metadata.
    const unknown = { ...strip(scan('sR06c', t(8, 12), { observationId: null, meta: { ...scan('x', t(8, 12)).meta, officerNumber: '' } })), officerNumber: '' };
    const up = await call('POST', '/api/sync', { body: { scans: [strip(captured), legacy, unknown], observations: [] }, headers: { 'X-Officer-Number': '4471' } });
    expect(up.json.accepted.scans).toEqual(['sR06a', 'sR06b', 'sR06c']);
    expect((await db.query("select officer_number, uploaded_by, officer_source from scans where id = 'sR06c'")).rows[0]).toEqual({ officer_number: null, uploaded_by: '4471', officer_source: null });
    const rows = async () => Object.fromEntries((await db.query<{ id: string; officer_number: string | null; uploaded_by: string | null; officer_source: string | null }>("select id, officer_number, uploaded_by, officer_source from scans where id in ('sR06a', 'sR06b')")).rows.map((r) => [r.id, [r.officer_number, r.uploaded_by, r.officer_source]]));
    // The older handset's officer is kept, marked as the officer when it was sent.
    expect(await rows()).toEqual({ sR06a: ['5123', '4471', 'capture'], sR06b: ['5123', '4471', 'upload'] });
    const history = (await call('GET', '/api/plate-history?plate=QXS987')).json.sightings as { id: string; officerNumber: string; officerAtUpload?: boolean }[];
    expect(history.filter((x) => x.id.startsWith('sR06')).map((x) => [x.id, x.officerNumber, !!x.officerAtUpload]).sort()).toEqual([['sR06a', '5123', false], ['sR06b', '5123', true], ['sR06c', null, false]]);
    // Sent again later (a payment check added): the capturing officer stays as first recorded.
    const again = strip(scan('sR06a', t(8, 10), { observationId: null, meta: { ...scan('x', t(8, 10)).meta, officerNumber: '6001' } }));
    await call('POST', '/api/sync', { body: { scans: [again], observations: [] }, headers: { 'X-Officer-Number': '6001' } });
    expect((await rows()).sR06a).toEqual(['5123', '4471', 'capture']);
  });

  it('review R09: hours and today are the council\'s, whatever the database session time zone', async () => {
    expect((await db.query<{ tz: string }>("select current_setting('TimeZone') tz")).rows[0]!.tz).not.toBe('Australia/Melbourne');
    const hours = async () => {
      const out = new Map<number, number>();
      for (const r of (await call('GET', '/api/console/analytics/offences', { staff: sup })).json.byHour as { h: number; n: number }[]) out.set(r.h, (out.get(r.h) ?? 0) + r.n);
      return out;
    };
    const before = await hours();
    // Summer, winter, and both daylight-saving changes in Melbourne (02:30 twice in April; 02:xx skipped in October).
    const cases: [string, number][] = [['2026-12-16T00:30:00Z', 11], ['2026-07-01T00:30:00Z', 10], ['2026-04-04T15:30:00Z', 2], ['2026-04-04T16:30:00Z', 2], ['2026-10-03T15:30:00Z', 1], ['2026-10-03T16:30:00Z', 3]];
    const numbers: string[] = [];
    for (const [at] of cases) {
      const n = await issue702();
      numbers.push(n);
      await db.query('update infringements set issued_at = $2 where number = $1', [n, at]);
    }
    const after = await hours();
    const want = new Map<number, number>();
    for (const [, h] of cases) want.set(h, (want.get(h) ?? 0) + 1);
    for (const h of new Set([...before.keys(), ...after.keys(), ...want.keys()])) expect((after.get(h) ?? 0) - (before.get(h) ?? 0), `hour ${h}`).toBe(want.get(h) ?? 0);
    expect((await call('GET', '/api/console/analytics/offences', { staff: sup })).json).toMatchObject({ timeZone: 'Australia/Melbourne', caseClass: 'operational' });

    // Today starts at the council's midnight: a notice just after it counts, one just before does not.
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const midnight = ['+11:00', '+10:00'].map((o) => Date.parse(`${day}T00:00:00${o}`)).find((ms) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: '2-digit', hourCycle: 'h23' }).format(ms) === '00')!;
    const today = async () => (await call('GET', '/api/console/summary', { staff: sup })).json.issued_today as number;
    await db.query("update infringements set issued_at = $2 where number = any($1)", [numbers, new Date(midnight - 86_400_000)]);
    const base0 = await today();
    await db.query('update infringements set issued_at = $2 where number = $1', [numbers[0], new Date(midnight + 60_000)]);
    await db.query('update infringements set issued_at = $2 where number = $1', [numbers[1], new Date(midnight - 60_000)]);
    expect(await today()).toBe(base0 + 1);
  });

  it('update cursors never pass a change that commits later than a higher-numbered one', async () => {
    const held = await issue702();
    const other = await issue702();
    const since = (await call('GET', '/api/updates?since=0')).json.cursor as number;
    // A change in flight: void requested in a transaction that has not committed yet.
    const c1 = await db.connect();
    await c1.query('begin');
    await c1.query('select pg_advisory_xact_lock(7101702)');
    await c1.query("update infringements set status = 'void_requested', updated_at = now(), change_no = nextval('change_seq') where number = $1", [held]);
    // A payment for another infringement waits for it rather than committing a higher number first.
    const paying = paidOutside(other);
    await new Promise((r) => setTimeout(r, 300));
    const mid = (await call('GET', `/api/updates?since=${since}`)).json;
    expect(mid.infringements).toEqual([]);
    expect(mid.cursor).toBe(since);
    await c1.query('commit');
    c1.release();
    expect((await paying).rowCount).toBe(1);
    const after = (await call('GET', `/api/updates?since=${since}`)).json;
    expect(after.infringements.map((x: { number: string; status: string }) => [x.number, x.status])).toEqual([[held, 'void_requested'], [other, 'paid']]);
  });

  it('a reissue signed offline after the original was paid is rejected, and the device keeps syncing', async () => {
    const original = await issue702();
    await paidOutside(original);
    const reissue = await issue702({ reissueOf: original }); // 200: kept in the chain
    const d = (await call('GET', `/api/console/infringements/${reissue}`, { staff: sup })).json;
    expect(d.infringement).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
    expect(d.statements.map((x: { type: string }) => x.type)).toEqual(['allocation', 'issue']);
    expect((await call('GET', `/api/console/infringements/${original}`, { staff: sup })).json.infringement.status).toBe('paid');
    const next = await issue702();
    expect((await call('GET', `/api/console/infringements/${next}`, { staff: sup })).json.infringement.status).toBe('issued');
    expect((await call('GET', '/api/updates?since=0')).json.infringements.find((x: { number: string }) => x.number === reissue)).toMatchObject({ status: 'rejected', rejection: { code: 'reissue' } });
  });

  const hit = (id: string, at: number, officer = '4471', patch: Record<string, unknown> = {}) => ({
    id, plate: 'ZQF907', hotListEntryId: 'e1', scanId: `scan-${id}`, at, officerNumber: officer, location: { lat: -37.81277, lng: 144.96443, accuracyM: 4 },
    entry: { make: 'Toyota', type: 'sedan', colour: 'Silver', riskLevel: 'extreme', risks: ['aggressive'], alertMessage: 'Do not approach — prior aggressive male driver', ownerDescription: 'Male, 40s' },
    where: { listName: 'Little Bourke St S', listId: 'l1', displayId: 'com-20055' }, ...patch,
  });
  const asOfficer = (n: string) => ({ headers: { 'X-Officer-Number': n } });

  it('hit synced, then SAFE & CLEAR with a note: logged to the plate history with officer and location', async () => {
    const ev = (kind: string, extra: Record<string, unknown>) => ({ id: `${kind}-h1`, kind, plate: 'ZQF907', key: 'ZQF907', hotListId: 'hl', hotListEntryId: 'e1', scanId: 'scan-h1', at: t(8, 30), atLocal: '', officerNumber: '4471', location: { lat: -37.81277, lng: 144.96443, accuracyM: 4 }, device: 't', ...extra });
    expect((await call('POST', '/api/sync', { body: { hotEvents: [ev('hit', { hit: hit('h1', t(8, 30)) })] } })).json.rejected).toEqual([]);
    expect((await call('GET', '/api/console/hits', { staff: 'D1' })).json.hits[0]).toMatchObject({ id: 'h1', response: null, officerNumber: '4471' });
    await call('POST', '/api/sync', { body: { hotEvents: [ev('acknowledged', { hitId: 'h1', response: 'safe_clear', note: 'Driver in car, did not approach', at: t(8, 30, 40) })] } });
    const p = await call('GET', '/api/hot-profile?plate=ZQF907');
    expect(p.json.history[0]).toMatchObject({ officerNumber: '4471', response: 'safe_clear', note: 'Driver in car, did not approach', where: 'Little Bourke St S' });
    expect(p.json.interactions).toEqual([expect.objectContaining({ note: 'Driver in car, did not approach' })]);
    expect(p.json.knownLocations[0]).toMatchObject({ label: 'Little Bourke St S (com-20055)', count: 1 });
    expect(p.json.entry).toMatchObject({ alertMessage: 'Do not approach — prior aggressive male driver', ownerDescription: 'Male, 40s' });
    expect((await runWatchdog(db, SAFETY, t(9))).softCode1).toEqual([]);
  });

  it("no acknowledgement: soft Code 1 to dispatch and the team supervisors on duty; radio requested; no response → branch Code 1 with its life cycle", async () => {
    const out = await call('POST', '/api/alerts/soft-code1', { body: { hit: hit('h2', t(8, 40)), at: t(8, 41), location: { lat: -37.8128, lng: 144.9644, accuracyM: 5 } } });
    // Server-made alerts have UUIDs (D38); the soft Code 1 is one per hit, however often it is sent.
    expect(out.json).toEqual({ id: expect.stringMatching(UUID), status: 'raised' });
    const soft = out.json.id as string;
    expect((await call('POST', '/api/alerts/soft-code1', { body: { hit: hit('h2', t(8, 40)) } })).json.id).toBe(soft); // idempotent
    const list = (staff: string) => call('GET', '/api/console/alerts', { staff }).then((r) => r.json.alerts.find((a: { id: string }) => a.id === soft));
    // Review F1 (owner 22/12/2026): every dispatcher and team supervisor on duty, whatever their team.
    expect(await list('S1')).toMatchObject({ kind: 'soft_code1', status: 'active', forMe: true, recipients: { roles: [], staffIds: ['D1', 'S1', 'S2'], fallback: false } });
    expect(await list('D1')).toMatchObject({ forMe: true });
    expect(await list('S2')).toMatchObject({ forMe: true });
    expect(await list('CL1')).toBeUndefined(); // BE-19: the compliance lead is off duty and not addressed
    expect((await call('GET', `/api/console/alerts/${soft}`, { staff: 'CL1' })).status).toBe(404);
    expect((await call('POST', `/api/console/alerts/${soft}/acknowledge`, { staff: 'CL1' })).status).toBe(403);
    expect((await call('POST', `/api/console/alerts/${soft}/acknowledge`, { staff: 'D1' })).json).toEqual({ status: 'radio_requested' });
    const esc = await call('POST', `/api/console/alerts/${soft}/escalate`, { staff: 'S1', body: { note: 'No answer on channel 2' } });
    expect(esc.json).toEqual({ status: 'escalated', code1: expect.stringMatching(UUID) });
    const c1 = esc.json.code1 as string;
    // Every handset in branch "parking" sees it (not only team A); the raising officer sees it as own.
    const other = await call('GET', '/api/alerts/live', asOfficer('5123'));
    expect(other.json.branch_code1[0]).toMatchObject({ id: c1, kind: 'code1', status: 'active', officerNumber: '4471', received: false, location: { lat: -37.8128 } });
    // The escalated Code 1 keeps the hot-list hit: branch handsets see the plate.
    expect(other.json.branch_code1[0].hit).toMatchObject({ plate: 'ZQF907' });
    expect((await call('GET', '/api/alerts/live', asOfficer('4471'))).json.own.map((a: { id: string }) => a.id)).toContain(c1);
    await call('POST', `/api/alerts/${c1}/receipt`, asOfficer('5123'));
    // A retried receipt (lost response) is still one receipt and one timeline event (review F6).
    expect((await call('POST', `/api/alerts/${c1}/receipt`, asOfficer('5123'))).json).toEqual({ ok: true });
    expect((await call('GET', '/api/alerts/live', asOfficer('5123'))).json.branch_code1[0].received).toBe(true);
    await call('POST', `/api/code1/${c1}/location`, { body: { lat: -37.8131, lng: 144.9650, accuracyM: 6, at: t(8, 44) } });
    expect((await call('POST', `/api/console/alerts/${c1}/acknowledge`, { staff: 'D1' })).json).toEqual({ status: 'acknowledged' });
    expect((await call('POST', `/api/console/alerts/${c1}/clear`, { staff: 'S1', body: {} })).status).toBe(422);
    expect((await call('POST', `/api/console/alerts/${c1}/clear`, { staff: 'S1', body: { outcome: 'Units attended, officer safe' } })).json).toEqual({ status: 'cleared' });
    const d = await call('GET', `/api/console/alerts/${c1}`, { staff: 'CL1' });
    expect(d.json.alert).toMatchObject({ status: 'cleared', outcome: 'Units attended, officer safe', escalatedFrom: soft, location: { lat: -37.8131 } });
    expect(d.json.receipts).toEqual([expect.objectContaining({ officerNumber: '5123' })]);
    expect(d.json.profile).toMatchObject({ plate: 'ZQF907' });
    expect(d.json.scanId).toBe('scan-h2');
    // A CODE 1 the officer presses later for the same hit is a new emergency, never merged into the cleared one.
    expect((await call('POST', '/api/code1', { body: { id: 'c1-late-h2', hit: hit('h2', t(8, 40)), at: t(8, 50) } })).json.id).toBe('c1-late-h2');
    expect(d.json.events.map((e: { action: string }) => e.action)).toEqual(['code1_raised', 'alarm_received', 'code1_acknowledged', 'code1_cleared']);
  });

  it("no team supervisor on duty: dispatch and the compliance lead on duty; radio OK resolves", async () => {
    const duty = (id: string, act: string) => call('POST', `/api/duty/officers/${id}/${act}`, { staff: 'CL1', body: {} });
    await duty('CL1', 'sign-on');
    await duty('S1', 'sign-off');
    await duty('S2', 'sign-off');
    try {
      const soft = (await call('POST', '/api/alerts/soft-code1', { body: { hit: hit('h3', t(8, 50)) } })).json.id as string;
      const a = (await call('GET', '/api/console/alerts', { staff: 'CL1' })).json.alerts.find((x: { id: string }) => x.id === soft);
      expect(a).toMatchObject({ forMe: true, recipients: { fallback: true, staffIds: ['D1', 'CL1'] } });
      expect(a.recipients.uncovered).toBeUndefined();
      expect((await call('POST', `/api/console/alerts/${soft}/radio-ok`, { staff: 'CL1', body: { note: 'Officer answered, safe' } })).json).toEqual({ status: 'resolved' });
    } finally {
      await duty('S1', 'sign-on');
      await duty('S2', 'sign-on');
      await duty('CL1', 'sign-off');
    }
  });

  it('review F1: only staff on duty are notified; nobody on duty falls back to every dispatcher and the lead; staff coming on duty see open alerts', async () => {
    const duty = (id: string, act: string) => call('POST', `/api/duty/officers/${id}/${act}`, { staff: 'CL1', body: {} });
    // Its own plate, so the hits stay out of ZQF907's history that later tests read.
    const raise = async (id: string, at: number) => (await call('POST', '/api/alerts/soft-code1', { body: { hit: hit(id, at, '4471', { plate: 'QF1F01', hotListEntryId: 'ef1' }) } })).json.id as string;
    const seen = (staff: string, id: string) => call('GET', '/api/console/alerts', { staff }).then((r) => r.json.alerts.find((a: { id: string }) => a.id === id));
    try {
      // A dispatcher on Code 26 is still on duty and notified.
      expect((await call('POST', '/api/duty/officers/D1/code26', { staff: 'CL1', body: { on: true, note: 'Meal break' } })).status).toBe(200);
      const a = await raise('hf1', t(9, 10));
      expect((await seen('D1', a)).recipients.staffIds).toEqual(['D1', 'S1', 'S2']);
      // A dispatcher signed off: no banner or chime (forMe false), but dispatch still sees every alert.
      await duty('D1', 'sign-off');
      const b = await raise('hf2', t(9, 12));
      expect(await seen('D1', b)).toMatchObject({ forMe: false, recipients: { roles: [], staffIds: ['S1', 'S2'], fallback: false } });
      expect(await seen('S1', b)).toMatchObject({ forMe: true });
      // Nobody on duty: today's routing, marked uncovered, so the officer is never left without a contact.
      await duty('S1', 'sign-off');
      await duty('S2', 'sign-off');
      const c = await raise('hf3', t(9, 14));
      expect(await seen('D1', c)).toMatchObject({ forMe: true, recipients: { roles: ['dispatch'], staffIds: ['CL1'], fallback: true, uncovered: true } });
      expect(await seen('CL1', c)).toMatchObject({ forMe: true });
      expect(await seen('S2', c)).toBeUndefined();
      // Handover: S2 comes on duty and sees the open alert without a new chime; the recipients kept are those notified at the time.
      await duty('S2', 'sign-on');
      expect(await seen('S2', c)).toMatchObject({ forMe: false, recipients: { staffIds: ['CL1'] } });
      expect((await call('GET', `/api/console/alerts/${c}`, { staff: 'S2' })).status).toBe(200);
      // Once closed, it leaves the incoming supervisor's console.
      expect((await call('POST', `/api/console/alerts/${c}/radio-ok`, { staff: 'D1' })).json).toEqual({ status: 'resolved' });
      expect(await seen('S2', c)).toBeUndefined();
      for (const id of [a, b]) await call('POST', `/api/console/alerts/${id}/radio-ok`, { staff: 'D1' });
    } finally {
      for (const id of ['S1', 'S2', 'D1']) await duty(id, 'sign-on');
    }
  });

  it('watchdog raises the soft Code 1 when the handset could not, once, after the grace period', async () => {
    await call('POST', '/api/hot-hits', { body: { hit: hit('h4', t(8, 55)) } });
    expect((await runWatchdog(db, SAFETY, t(8, 56, 10))).softCode1).toEqual([]); // within deadline + grace
    const raised = (await runWatchdog(db, SAFETY, t(8, 56, 30))).softCode1;
    expect(raised).toEqual([expect.stringMatching(UUID)]);
    const soft = raised[0]!;
    expect((await runWatchdog(db, SAFETY, t(8, 57))).softCode1).toEqual([]);
    const a = (await call('GET', '/api/console/alerts', { staff: 'D1' })).json.alerts.find((x: { id: string }) => x.id === soft);
    expect(a).toMatchObject({ raisedBy: 'server_watchdog', status: 'active' });
    // A late SAFE & CLEAR shows on the open soft Code 1; dispatch still confirms by radio.
    await call('POST', '/api/hot-hits/h4/response', { body: { response: 'safe_clear', at: t(8, 57, 30) } });
    expect((await call('GET', '/api/console/alerts', { staff: 'D1' })).json.alerts.find((x: { id: string }) => x.id === soft)).toMatchObject({ officerResponse: 'safe_clear', status: 'active' });
    await call('POST', `/api/console/alerts/${soft}/radio-ok`, { staff: 'D1' });
  });

  it('review R2: a soft Code 1 resolved during a watchdog pass does not stop the pass; overlapping passes do not run at once', async () => {
    const auto = { ...SAFETY, radioEscalateSeconds: 30 };
    const raise = async (id: string, at: number) => {
      const soft = (await call('POST', '/api/alerts/soft-code1', { body: { hit: hit(id, at, '4471', { plate: 'QR2R02', hotListEntryId: 'er2' }), at } })).json.id as string;
      expect((await call('POST', `/api/console/alerts/${soft}/acknowledge`, { staff: 'D1' })).json).toEqual({ status: 'radio_requested' });
      return soft;
    };
    const first = await raise('hr2a', t(9, 20));
    const second = await raise('hr2b', t(9, 21));
    // Both overdue for a radio response, the first older. Dispatch holds the first while resolving it.
    await db.query("update alerts set acknowledged_at = now() - interval '10 minutes' where id = $1", [first]);
    await db.query("update alerts set acknowledged_at = now() - interval '5 minutes' where id = $1", [second]);
    const consoleSide = await db.connect();
    try {
      await consoleSide.query('begin');
      await consoleSide.query('select 1 from alerts where id = $1 for update', [first]);
      const pass = runWatchdog(db, auto, Date.now());
      // A second pass started meanwhile skips rather than racing the first.
      for (let i = 0; i < 50 && !(await db.query("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like '%for update%'")).rowCount; i++) await new Promise((r) => setTimeout(r, 20));
      expect(await runWatchdog(db, auto, Date.now())).toMatchObject({ skipped: true, softCode1: [], escalated: [] });
      await consoleSide.query("update alerts set status = 'resolved', closed_at = now() where id = $1", [first]);
      await consoleSide.query('commit');
      const out = await pass;
      expect(out.escalated).toHaveLength(1);
      expect(out.errors).toEqual([]);
      const s2 = (await db.query('select status, escalated_to from alerts where id = $1', [second])).rows[0];
      expect(s2).toMatchObject({ status: 'escalated', escalated_to: out.escalated[0] });
      expect((await db.query('select status from alerts where id = $1', [first])).rows[0].status).toBe('resolved');
    } finally {
      consoleSide.release();
      await db.query("update alerts set status = 'cleared', closed_at = now() where kind = 'code1' and escalated_from = any($1) and status in ('active', 'acknowledged')", [[first, second]]);
    }
  });

  it('Confirmed sends interaction: stored, shown to consoles and logged; other answers are refused (owner 12/12/2026)', async () => {
    await call('POST', '/api/hot-hits', { body: { hit: hit('h11', t(10, 0), '4471', { plate: 'QF1101', hotListEntryId: 'e11' }) } });
    expect((await call('POST', '/api/hot-hits/h11/response', { body: { response: 'argued', at: t(10, 0, 20) } })).status).toBe(422);
    await call('POST', '/api/hot-hits/h11/response', { body: { response: 'interaction', note: 'Spoke with the driver', at: t(10, 0, 30) } });
    expect((await call('GET', '/api/console/hits', { staff: 'D1' })).json.hits.find((x: { id: string }) => x.id === 'h11')).toMatchObject({ response: 'interaction', note: 'Spoke with the driver' });
    await runWatchdog(db, SAFETY, t(10, 5));
    expect((await db.query("select count(*)::int as n from alerts where hit_id = 'h11'")).rows[0].n).toBe(0); // answered: no soft Code 1
  });

  it('CODE 1 is accepted from a handset with no officer number (hit and Code 1 take the officer the device is registered to)', async () => {
    const res = await call('POST', '/api/code1', { body: { id: 'c1-anon', hit: hit('h6', t(9, 1), '', { plate: 'QF8877' }), at: t(9, 1, 5), location: null } });
    expect(res.json).toEqual({ id: 'c1-anon', status: 'raised' });
    expect((await call('GET', '/api/console/hits', { staff: 'D1' })).json.hits.find((x: { id: string }) => x.id === 'h6')).toMatchObject({ officerNumber: '4471', respondedBy: '4471', response: 'code1' });
    expect((await call('GET', '/api/console/alerts/c1-anon', { staff: 'D1' })).json.alert.officerNumber).toBe('4471');
    await call('POST', '/api/console/alerts/c1-anon/cancel', { staff: 'D1', body: { reason: 'test' } });
  });

  it('an open Code 1 stays in the handsets\' live feed however old; it leaves when closed', async () => {
    const old = t(9) - 13 * 3600_000;
    expect((await call('POST', '/api/code1', { body: { id: 'c1-old', cause: 'officer_duress', at: old, location: null }, ...asOfficer('4471') })).json).toMatchObject({ id: 'c1-old' });
    const ids = (r: { json: Record<string, { id: string }[]> }, k: string) => r.json[k]!.map((a) => a.id);
    expect(ids(await call('GET', '/api/alerts/live', asOfficer('5123')), 'branch_code1')).toContain('c1-old');
    expect(ids(await call('GET', '/api/alerts/live', asOfficer('4471')), 'own')).toContain('c1-old');
    await call('POST', '/api/console/alerts/c1-old/cancel', { staff: 'D1', body: { reason: 'test' } });
    // Closed just now: still shown (recent history) as cancelled, so handsets stop the alarm.
    expect((await call('GET', '/api/alerts/live', asOfficer('5123'))).json.branch_code1.find((a: { id: string }) => a.id === 'c1-old')).toMatchObject({ status: 'cancelled' });
  });

  it('recent closed history never pushes an open Code 1 off the live feed', async () => {
    await call('POST', '/api/code1', { body: { id: 'c1-open-old', cause: 'officer_duress', at: t(9) - 3600_000, location: null }, ...asOfficer('4471') });
    for (let i = 0; i < 21; i++) {
      await call('POST', '/api/code1', { body: { id: `c1-closed-${i}`, cause: 'officer_duress', at: t(9) - 1800_000 + i * 1000, location: null }, ...asOfficer('4471') });
      await call('POST', `/api/console/alerts/c1-closed-${i}/cancel`, { staff: 'D1', body: { reason: 'test' } });
    }
    const live = (await call('GET', '/api/alerts/live', asOfficer('5123'))).json.branch_code1 as { id: string; status: string }[];
    expect(live.find((a) => a.id === 'c1-open-old')).toMatchObject({ status: 'active' });
    expect(live.filter((a) => a.status === 'cancelled').length).toBeLessThanOrEqual(20);
    expect((await call('GET', '/api/alerts/live', asOfficer('4471'))).json.own.map((a: { id: string }) => a.id)).toContain('c1-open-old');
    await call('POST', '/api/console/alerts/c1-open-old/cancel', { staff: 'D1', body: { reason: 'test' } });
  });

  it("the handset's timeout soft Code 1 waits for an answer being recorded and then raises nothing", async () => {
    const h10 = hit('h10', t(8, 5), '4471', { plate: 'RCE010', hotListEntryId: 'e10' });
    await call('POST', '/api/hot-hits', { body: { hit: h10 } });
    const c1 = await db.connect();
    await c1.query('begin');
    await c1.query("update hot_hits set response = 'safe_clear', responded_at = now() where id = 'h10'"); // answer in flight
    const soft = call('POST', '/api/alerts/soft-code1', { body: { hit: h10, at: t(8, 6) } });
    await new Promise((r) => setTimeout(r, 300));
    await c1.query('commit');
    c1.release();
    expect((await soft).json).toMatchObject({ id: null, status: 'not_needed', response: 'safe_clear' });
  });

  it('review F2: every open alert reaches the console, however many; only closed history is bounded', async () => {
    const softs: string[] = [];
    for (const id of ['hcap1', 'hcap2']) softs.push((await call('POST', '/api/alerts/soft-code1', { body: { hit: hit(id, t(8, 40), '4471', { plate: `CAP${id.slice(-1)}00`, hotListEntryId: `e-${id}` }) } })).json.id);
    // 201 open full Code 1s (acknowledged, newer than the soft ones) and 201 closed ones, cloned from a soft alert.
    const clone = (prefix: string, status: string, closed: boolean) => db.query(
      `insert into alerts select (jsonb_populate_record(null::alerts, to_jsonb(a) || jsonb_build_object(
         'id', $2 || g, 'kind', 'code1', 'status', $3::text, 'hit_id', null, 'raised_at', a.raised_at + (g || ' seconds')::interval,
         'closed_at', case when $4 then a.raised_at + (g || ' seconds')::interval end))).*
       from alerts a, generate_series(1, 201) g where a.id = $1`, [softs[0], prefix, status, closed]);
    await clone('cap-open-', 'acknowledged', false);
    await clone('cap-closed-', 'cleared', true);
    const ids = async (q: string) => (await call('GET', `/api/console/alerts${q}`, { staff: 'D1' })).json.alerts.map((a: { id: string }) => a.id) as string[];
    const open = await ids('');
    for (const id of softs) expect(open).toContain(id);
    expect(open.filter((x) => x.startsWith('cap-open-'))).toHaveLength(201);
    expect(new Set(open).size).toBe(open.length);
    const all = await ids('?scope=all');
    for (const id of softs) expect(all).toContain(id);
    expect(all.filter((x) => x.startsWith('cap-open-'))).toHaveLength(201);
    expect(all.filter((x) => x.startsWith('cap-closed-')).length).toBeLessThanOrEqual(200);
    await db.query(`update alerts set status = 'cleared', closed_at = now() where id like 'cap-open-%' or id = any($1)`, [softs]);
  });

  it('the watchdog raises nothing for a hit answered after its overdue check (stale row)', async () => {
    await call('POST', '/api/hot-hits', { body: { hit: hit('h9', t(8, 0), '4471', { plate: 'WDG909', hotListEntryId: 'e9' }) } });
    const stale = { id: 'h9', officer_number: '4471', device_key_id: key.keyId, lat: null, lng: null, accuracy_m: null }; // as the overdue query saw it
    await call('POST', '/api/hot-hits/h9/response', { body: { response: 'safe_clear', at: t(8, 2), officerNumber: '4471' } }); // answered meanwhile
    expect(await raiseOverdueSoftCode1(db, SAFETY, stale, t(9))).toEqual({ id: '', created: false });
    expect((await call('GET', '/api/console/alerts?scope=all', { staff: 'D1' })).json.alerts.find((a: { hitId: string }) => a.hitId === 'h9')).toBeUndefined();
  });

  it('a hit reported before the officer number was known takes the number of the officer who answers it', async () => {
    const h8 = hit('h8', t(9, 3), '', { plate: 'RSP808', hotListEntryId: 'e8' });
    await call('POST', '/api/hot-hits', { body: { hit: h8 } });
    const listed = async () => (await call('GET', '/api/console/hits', { staff: 'D1' })).json.hits.find((x: { id: string }) => x.id === 'h8');
    expect(await listed()).toMatchObject({ officerNumber: 'unknown', response: null });
    await call('POST', '/api/hot-hits/h8/response', { body: { response: 'safe_clear', note: 'Vehicle unattended', at: t(9, 3, 30), officerNumber: '4471', hit: { ...h8, officerNumber: '4471' } } });
    expect(await listed()).toMatchObject({ officerNumber: '4471', respondedBy: '4471', response: 'safe_clear' });
    const p = (await call('GET', '/api/hot-profile?plate=RSP808')).json;
    expect(p.history[0]).toMatchObject({ officerNumber: '4471', respondedBy: '4471', response: 'safe_clear' });
    expect(p.interactions[0]).toMatchObject({ officerNumber: '4471', note: 'Vehicle unattended' });
  });

  it('CODE 1 without an officer header (number typed on the pop-up) is raised for the hit\'s officer and routed to their branch', async () => {
    const r = await call('POST', '/api/code1', { body: { id: 'c1-typed', hit: hit('h7', t(9, 2), '4471', { plate: 'TYP701', hotListEntryId: 'e7' }), at: t(9, 2, 5), location: null } });
    expect(r.json).toEqual({ id: 'c1-typed', status: 'raised' });
    const d = await call('GET', '/api/console/alerts/c1-typed', { staff: 'D1' });
    expect(d.json.alert).toMatchObject({ officerNumber: '4471', team: 'A', branch: 'parking' });
    expect((await call('POST', '/api/code1/c1-typed/cancel', { body: { reason: 'test' }, ...asOfficer('4471') })).json).toEqual({ status: 'cancelled' });
  });

  it('CODE 1 from the pop-up: hit answered code1, Code 1 raised; the officer can cancel it as raised in error', async () => {
    const r = await call('POST', '/api/code1', { body: { id: 'c1-pop', hit: hit('h5', t(9, 0)), at: t(9, 0, 5), location: { lat: -37.81, lng: 144.96 } }, ...asOfficer('4471') });
    expect(r.json).toEqual({ id: 'c1-pop', status: 'raised' });
    expect((await call('GET', '/api/hot-profile?plate=ZQF907')).json.history[0]).toMatchObject({ response: 'code1', alerts: [{ kind: 'code1', status: 'active' }] });
    expect((await call('POST', '/api/code1/c1-pop/cancel', { body: { reason: 'pressed by mistake' }, ...asOfficer('5123') })).status).toBe(403);
    expect((await call('POST', '/api/code1/c1-pop/cancel', { body: { reason: 'pressed by mistake' }, ...asOfficer('4471') })).json).toEqual({ status: 'cancelled' });
  });

  it('sync stores scans and timings; evidence must match the SHA-256 recorded at capture', async () => {
    const bytes = Buffer.from('jpeg-bytes-for-test');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const { image: _i, thumb: _t, ...s } = scan('s9', t(9, 5), { sha256: sha, warning: { offenceCode: '728', at: t(9, 5), timeFrom: t(9, 5), officerNumber: '4471' }, outcome: 'hot_sighting', plate: 'ZQF907', key: 'ZQF907' });
    const res = await call('POST', '/api/sync', { body: { scans: [{ ...s, thumbJpegBase64: bytes.toString('base64') }], observations: [obs702], hotEvents: [] } });
    expect(res.json).toMatchObject({ accepted: { scans: ['s9'], observations: ['o1'] }, rejected: [] });
    expect((await call('PUT', '/api/evidence/s9', { raw: Buffer.from('other'), headers: { 'X-Content-SHA256': sha, 'Content-Type': 'image/jpeg' } })).json).toMatchObject({ error: 'sha256' });
    expect((await call('PUT', '/api/evidence/s9', { raw: bytes, headers: { 'X-Content-SHA256': sha, 'Content-Type': 'image/jpeg' } })).json).toMatchObject({ verifiedAgainstCapture: true });
    const photo = await db.query('select storage_key, bytes from evidence where scan_id = $1', ['s9']);
    expect(photo.rows[0]).toEqual({ storage_key: `evidence-${sha}`, bytes: null });
    expect(await localPhotos(photoDirectory).get(`evidence-${sha}`)).toEqual(bytes);
    const repeat = await call('POST', '/api/sync', { body: { scans: [s], observations: [obs702] } });
    expect(repeat.json.accepted).toMatchObject({ scans: ['s9'], observations: ['o1'] });
    const collision = await call('POST', '/api/sync', { body: { scans: [{ ...s, sha256: 'b'.repeat(64) }] } });
    expect(collision.json.rejected).toMatchObject([{ kind: 'scan', id: 's9' }]);
    const feed = await call('GET', '/api/console/scans', { staff: 'D1' });
    expect(feed.json.scans[0]).toMatchObject({ id: 's9', plate: 'ZQF907', hasThumb: true, hasEvidence: true, warning: s.warning });
  });

  it('WS3: a sighting\'s detail holds its segment, restriction and segment scan set, newest first, officers by number only', async () => {
    const seg = timed({ id: 'ws3-list', displayId: 'com-30001', segment: { street: 'Sample Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', side: 'north', suburb: 'Testville' }, restrictions: [r2P({ id: 'ws3-r', description: '' })] });
    const other = timed({ id: 'ws3-other', segment: { street: 'Mock Avenue', fromStreet: 'Trial Street', toStreet: 'Sample Road', side: 'east', suburb: 'Testville' } });
    for (const l of [seg, other]) await db.query("insert into lists (id, type, source, body, updated_at, change_no) values ($1, 'timed', 'system', $2, now(), nextval('list_change_no'))", [l.id, l]);
    await db.query("insert into observations (id, list_id, plate, status, started_at, data) values ('ws3-o', 'ws3-list', 'WSD301', 'overstay', $1, $2)", [new Date(t(7, 31)), { restrictionId: 'ws3-r', restrictionCode: '2P', startedAt: t(7, 31) }]);
    const put = (id: string, at: number, o: { list?: string | null; obs?: string | null; plate?: string; outcome?: string; officer?: string; where?: [number, number, number] | null } = {}) =>
      db.query(
        `insert into scans (id, list_id, plate, plate_key, outcome, captured_at, lat, lng, accuracy_m, sha256, observation_id, officer_number, data)
         values ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id, o.list === undefined ? 'ws3-list' : o.list, o.plate ?? 'WSD301', o.outcome ?? 'recorded', new Date(at), o.where === null ? null : (o.where?.[0] ?? -37.81), o.where === null ? null : (o.where?.[1] ?? 144.96), o.where === null ? null : (o.where?.[2] ?? 6), 'c'.repeat(64), o.obs === undefined ? 'ws3-o' : o.obs, o.officer ?? '4471', { payment: { status: 'not_found', source: 'easypark' } }],
      );
    await put('ws3-1', t(7, 31), { officer: '6001' });
    await put('ws3-2', t(7, 52), { officer: '5123', where: null });
    await put('ws3-3', t(8, 5), { officer: '5123' });
    await put('ws3-4', t(8, 28));
    await put('ws3-5', t(10, 42), { outcome: 'overstay' });
    // Left out: the same plate on another segment, another plate on this segment, and the same plate here in another timing.
    await put('ws3-x-seg', t(9), { list: 'ws3-other', obs: 'ws3-o2' });
    await put('ws3-x-plate', t(9, 1), { plate: 'WSD302' });
    await put('ws3-x-obs', t(9, 2), { obs: 'ws3-o3' });
    await db.query("insert into evidence (scan_id, sha256, mime, bytes) values ('ws3-5', $1, 'image/jpeg', $2)", ['c'.repeat(64), Buffer.from('jpeg')]);

    const res = await call('GET', '/api/console/scans/ws3-3/detail', { staff: 'D1' });
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    const d = res.json;
    expect(d.scan).toMatchObject({ id: 'ws3-3', plate: 'WSD301', outcome: 'recorded', capturedAt: t(8, 5), officerNumber: '5123', location: { lat: -37.81, lng: 144.96, accuracyM: 6 }, hasEvidence: false, payment: { status: 'not_found' } });
    expect(d.segment).toEqual({ listId: 'ws3-list', displayId: 'com-30001', street: 'Sample Street', fromStreet: 'Demo Road', toStreet: 'Example Parade', side: 'north', suburb: 'Testville' });
    expect(d.restriction).toMatchObject({ code: '2P', limitMinutes: 120, days: expect.any(Array), startTime: expect.any(String), endTime: expect.any(String) });
    expect(d.timing).toEqual({ observationId: 'ws3-o', startedAt: t(7, 31), status: 'overstay' });
    expect(d.infringement).toBeNull();
    expect(d.set.map((x: { id: string }) => x.id)).toEqual(['ws3-5', 'ws3-4', 'ws3-3', 'ws3-2', 'ws3-1']);
    expect(d.setTotal).toBe(5);
    expect(d.set[0]).toEqual({ id: 'ws3-5', capturedAt: t(10, 42), outcome: 'overstay', officerNumber: '4471', location: { lat: -37.81, lng: 144.96, accuracyM: 6 }, hasThumb: false, hasEvidence: true, warning: null, infringement: null, officerSource: null });
    expect(d.setFirstAt).toBe(t(7, 31));
    expect(d.set[3]).toMatchObject({ id: 'ws3-2', location: null });
    // Owner 21/12/2026: an operational view shows officers by number only, never by name.
    expect(JSON.stringify(d)).not.toMatch(/Officer 4471|Officer 5123|Sgt Lee|Dispatcher Kim/);

    // How the officer was recorded travels with the number, as the Sightings rows show it (Codex P2 on #114).
    await db.query("update scans set officer_source = 'upload' where id = 'ws3-4'");
    await db.query("update scans set officer_number = null, claimed_officer = '6001' where id = 'ws3-1'");
    const who = (await call('GET', '/api/console/scans/ws3-4/detail', { staff: 'D1' })).json;
    expect(who.scan).toMatchObject({ officerNumber: '4471', officerSource: 'upload' });
    expect(who.set.find((x: { id: string }) => x.id === 'ws3-1')).toMatchObject({ officerNumber: null, claimedOfficer: '6001' });
    expect(who.set.find((x: { id: string }) => x.id === 'ws3-4')).toMatchObject({ officerSource: 'upload' });

    // The restriction the handset saw at capture wins over the list as it is now (Codex P2 on #114).
    await db.query(`update scans set data = data || '{"meta": {"restriction": {"id": "ws3-r", "code": "1P", "limitMinutes": 60, "days": [1, 2, 3, 4, 5], "startTime": "09:00", "endTime": "17:00", "description": ""}}}' where id = 'ws3-3'`);
    expect((await call('GET', '/api/console/scans/ws3-3/detail', { staff: 'D1' })).json.restriction).toMatchObject({ code: '1P', limitMinutes: 60, startTime: '09:00', endTime: '17:00' });
    // Without a snapshot (an older scan), the list's restriction.
    expect((await call('GET', '/api/console/scans/ws3-4/detail', { staff: 'D1' })).json.restriction).toMatchObject({ code: '2P', limitMinutes: 120 });

    // A scan with no timing: grouped with untimed scans of the same plate on the same segment on the same council day.
    await put('ws3-u1', t(11), { obs: null });
    await put('ws3-u2', t(11, 30), { obs: null });
    await put('ws3-u0', t(11) - 86_400_000, { obs: null });
    const untimed = (await call('GET', '/api/console/scans/ws3-u1/detail', { staff: 'D1' })).json;
    expect(untimed.set.map((x: { id: string }) => x.id)).toEqual(['ws3-u2', 'ws3-u1']);
    expect(untimed.timing).toBeNull();
    expect(untimed.restriction).toBeNull();

    // A scan with no segment: only itself.
    await put('ws3-n', t(12), { list: null, obs: null });
    const alone = (await call('GET', '/api/console/scans/ws3-n/detail', { staff: 'D1' })).json;
    expect(alone).toMatchObject({ segment: null, set: [{ id: 'ws3-n' }], setTotal: 1 });

    // At most 50 in the set, newest first; setTotal tells how many there are.
    await db.query("insert into observations (id, list_id, plate, status, started_at, data) values ('ws3-big', 'ws3-list', 'WSD399', 'active', $1, '{}')", [new Date(t(6))]);
    for (let i = 0; i < 55; i++) await put(`ws3-b${String(i).padStart(2, '0')}`, t(6) + i * 60_000, { plate: 'WSD399', obs: 'ws3-big' });
    const big = (await call('GET', '/api/console/scans/ws3-b00/detail', { staff: 'D1' })).json;
    expect(big.set).toHaveLength(50);
    expect(big.set[0].id).toBe('ws3-b54');
    expect(big.setTotal).toBe(55);
    // "On segment" counts from the set's first scan, which is beyond the 50 listed (Codex P2 on #114).
    expect(big.setFirstAt).toBe(t(6));
    // An earlier scan keeps its warning and infringement, so the history shows them (Codex P2 on #114).
    await db.query(`update scans set data = data || '{"warning": {"offenceCode": "702", "at": 0}}' where id = 'ws3-b52'`);
    await db.query("insert into infringements (number, key_id, scan_id, officer_number, status, offence_code, issued_at, allocated_at) values ('WS3-702-B', $1, 'ws3-b51', '4471', 'issued', '702', $2, $2)", [key.keyId, new Date(t(7))]);
    const marked = (await call('GET', '/api/console/scans/ws3-b54/detail', { staff: 'D1' })).json.set;
    expect(marked[2]).toMatchObject({ id: 'ws3-b52', warning: { offenceCode: '702' }, infringement: null });
    expect(marked[3]).toMatchObject({ id: 'ws3-b51', warning: null, infringement: { offenceCode: '702', status: 'issued' } });
    await db.query("delete from infringements where number = 'WS3-702-B'");
    expect(big.scan.id).toBe('ws3-b00');

    // Unknown scan: 404. Staff auth applies.
    expect((await call('GET', '/api/console/scans/nope/detail', { staff: 'D1' })).status).toBe(404);
    expect((await call('GET', '/api/console/scans/ws3-3/detail', { token: 'wrong-token', device: false })).status).toBe(401);
    // The lists here are only for this test: later tests count the lists the server holds.
    await db.query("delete from lists where id in ('ws3-list', 'ws3-other')");
  });

  it('WS3: a sighting\'s detail names the infringement issued from it, so the drawer can open it', async () => {
    await db.query("insert into scans (id, list_id, plate, plate_key, outcome, captured_at, sha256, data) values ('ws3-inf', null, 'WSD310', 'WSD310', 'overstay', $1, $2, '{}')", [new Date(t(9)), 'd'.repeat(64)]);
    const inf = (number: string, status: string, o: { reissuedBy?: string; at?: number } = {}) =>
      db.query("insert into infringements (number, key_id, scan_id, officer_number, status, offence_code, issued_at, allocated_at, reissued_by) values ($1, $2, 'ws3-inf', '4471', $3, '702', $4, $5, $6)", [number, key.keyId, status, o.at === undefined ? null : new Date(o.at), new Date(o.at ?? t(9)), o.reissuedBy ?? null]);
    const none = (await call('GET', '/api/console/scans/ws3-inf/detail', { staff: 'D1' })).json;
    expect(none.infringement).toBeNull();
    // A number allocated and then cancelled is not an infringement.
    await inf('WS3-702-C', 'cancelled');
    expect((await call('GET', '/api/console/scans/ws3-inf/detail', { staff: 'D1' })).json.infringement).toBeNull();
    // Issued, then voided by a reissue: the drawer opens the reissue, the infringement in force.
    await inf('WS3-702-2', 'issued', { at: t(9, 10) });
    await inf('WS3-702-1', 'voided', { at: t(9, 5), reissuedBy: 'WS3-702-2' });
    expect((await call('GET', '/api/console/scans/ws3-inf/detail', { staff: 'D1' })).json.infringement).toEqual({ number: 'WS3-702-2', status: 'issued', offenceCode: '702' });

    // Voided on its own (no reissue): the detail still names it, voided, for the drawer to open, but
    // it is not in force, so the set does not give it as the scan's result (Codex P2 on #114).
    await db.query("insert into scans (id, list_id, plate, plate_key, outcome, captured_at, sha256, data) values ('ws3-void', null, 'WSD311', 'WSD311', 'overstay', $1, $2, '{}')", [new Date(t(9)), 'd'.repeat(64)]);
    await db.query("insert into infringements (number, key_id, scan_id, officer_number, status, offence_code, issued_at, allocated_at) values ('WS3-701-V', $1, 'ws3-void', '4471', 'voided', '701', $2, $2)", [key.keyId, new Date(t(9, 5))]);
    const voided = (await call('GET', '/api/console/scans/ws3-void/detail', { staff: 'D1' })).json;
    expect(voided.infringement).toEqual({ number: 'WS3-701-V', status: 'voided', offenceCode: '701' });
    expect(voided.set).toEqual([expect.objectContaining({ id: 'ws3-void', infringement: null })]);
    await db.query("delete from infringements where number in ('WS3-701-V', 'WS3-702-1', 'WS3-702-2', 'WS3-702-C')");
  });

  it('payment lookup finds a paid session testers created', async () => {
    expect((await call('POST', '/api/console/paid-sessions', { staff: 'D1', body: { plate: '1qr6qx', source: 'easypark', sourceRef: '7514', segmentId: 'synthetic-1', parkingAreaId: '645', side: 'south', paidFrom: t(8, 0), paidTo: t(10, 15) } })).status).toBe(200);
    expect((await call('GET', `/api/payments/lookup?plate=1QR6QX&at=${t(9)}`)).json.sessions).toMatchObject([
      { source: 'easypark', sourceRef: '7514', paidTo: t(10, 15), segmentId: 'synthetic-1', parkingAreaId: '645', side: 'south' },
    ]);
    expect((await call('GET', `/api/payments/lookup?plate=QF8877&at=${t(9)}`)).json.session).toBeNull();
    expect((await call('POST', '/api/console/paid-sessions', { staff: 'D1', body: { plate: '1ur6yf', source: 'easypark', sourceRef: '7514', paidFrom: t(8, 0), paidTo: t(10, 15) } })).status).toBe(200);
    expect((await call('GET', `/api/payments/lookup?plate=1UR6YF&at=${t(9)}&ref=7514`)).json.session).toMatchObject({ source: 'easypark', sourceRef: '7514', paidTo: t(10, 15) });
    expect((await call('GET', `/api/payments/lookup?plate=DA8899&at=${t(9)}`)).json.session).toBeNull();
    // WF-S30 rev B (OQ30-11): every payment in the 24 hours before the scan, with segment and side.
    expect((await call('POST', '/api/console/paid-sessions', { staff: 'D1', body: { plate: '1UR6YF', source: 'easypark', sourceRef: '7520', segmentId: 'com-20056', side: 'south', paidFrom: t(7, 0), paidTo: t(8, 30) } })).status).toBe(200);
    const all = (await call('GET', `/api/payments/lookup?plate=1UR6YF&at=${t(9)}`)).json.sessions;
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ sourceRef: '7514', segmentId: null, paidTo: t(10, 15) });
    expect(all[1]).toMatchObject({ sourceRef: '7520', segmentId: 'com-20056', side: 'south' });
    expect((await call('GET', `/api/payments/lookup?plate=DA8899&at=${t(9)}`)).json.sessions).toEqual([]);
    // Older handsets: `session` still honours `ref` (review finding).
    expect((await call('GET', `/api/payments/lookup?plate=1UR6YF&at=${t(9)}&ref=7520`)).json.session).toMatchObject({ sourceRef: '7520' });
    expect((await call('GET', `/api/payments/lookup?plate=1UR6YF&at=${t(9)}&ref=9999`)).json.session).toBeNull();
  });

  it('analytics split 702 by the derived internal classification; the console never shows "702e" as a code', async () => {
    const a = await call('GET', '/api/console/analytics/offences', { staff: sup });
    const codes = a.json.byCode as { offence_code: string; variant: string; n: number }[];
    expect(codes.every((x) => ['701', '702', '728', '621'].includes(x.offence_code))).toBe(true);
    expect(codes.find((x) => x.offence_code === '702' && x.variant === 'no_payment')?.n).toBeGreaterThan(0);
  });

  it('dev seed kerbs keep distinct list ids through sync: a sighting on each side of Ashworth Street (PR 26 review)', async () => {
    const seed = JSON.parse(readFileSync(new URL('../datasets/dev-seed/platewatch-dev-seed.backup.json', import.meta.url), 'utf8')) as { lists: { id: string; name: string; segment?: { side: string } }[] };
    const sides = seed.lists.filter((l) => l.name.includes('Ashworth Street | Bleakhouse Lane to Philipson Street'));
    expect(sides.map((l) => l.segment?.side).sort()).toEqual(['north', 'south']);
    const scans = sides.map((l, i) => { const { image: _i, thumb: _t, ...x } = scan(`seed-side-${i}`, t(10, i), { listId: l.id, plate: 'SEED01', key: 'SEED01', observationId: undefined }); return x; });
    expect((await call('POST', '/api/sync', { body: { scans } })).json).toMatchObject({ accepted: { scans: scans.map((x) => x.id) }, rejected: [] });
    const back = (await call('GET', '/api/plate-history?plate=SEED01')).json.sightings as { id: string; listId: string }[];
    expect(Object.fromEntries(back.map((x) => [x.id, x.listId]))).toEqual(Object.fromEntries(scans.map((x) => [x.id, x.listId])));
  });

  it('council plate history: every officer\'s sightings of a plate, newest first, no images (WS3 4.2)', async () => {
    expect((await call('GET', '/api/plate-history?plate=')).status).toBe(400);
    const h = await call('GET', '/api/plate-history?plate=zqf-907');
    expect(h.json.sightings.length).toBeGreaterThan(0);
    expect(h.json.sightings[0]).toMatchObject({ plate: 'ZQF907', mine: true });
    expect(Object.keys(h.json.sightings[0]).sort()).toEqual(['capturedAt', 'id', 'listId', 'location', 'mine', 'officerNumber', 'outcome', 'plate']);
    const at = h.json.sightings.map((x: { capturedAt: number }) => x.capturedAt);
    expect([...at].sort((a, b) => b - a)).toEqual(at);
  });

  describe('WS5: lists and tags shared through PostgreSQL (owner, 2026-12-07)', () => {
    const handset = (keyId: string, officer: string) => ({ device: false as const, headers: { 'X-Device-Key': keyId, 'X-Officer-Number': officer } });
    /** A registered, approved handset of this officer. */
    const approved = async (officer: string) => {
      const k = await newHandset();
      await db.query("insert into devices (key_id, public_jwk, officer_number, status) values ($1,$2,$3,'approved')", [k.keyId, JSON.stringify(k.publicJwk), officer]);
      return handset(k.keyId, officer);
    };
    let A: ReturnType<typeof handset>;
    let B: ReturnType<typeof handset>;
    beforeAll(async () => { A = await approved('4471'); B = await approved('5123'); });
    const hot = (id: string, updatedAt: number, name = 'Stolen vehicles', origin: 'system' | 'officer' = 'system') =>
      ({ id, type: 'hot', name, notes: '', createdAt: t(7), updatedAt, entries: [], source: origin === 'system' ? { origin, importedFrom: 'hot.csv', importedAt: t(7) } : { origin, serviceDay: '2026-11-21' } });
    const pull = async (opts: object, after = 0) => (await call('GET', `/api/lists?after=${after}`, opts)).json;

    it('development: a list made on one handset reaches the other; the later edit wins; deletions follow', async () => {
      expect((await call('GET', '/api/devices/me')).json).toMatchObject({ listMode: 'development' });
      expect((await call('PUT', '/api/lists/hot-1', { ...A, body: { list: hot('hot-1', t(8)) } })).json).toMatchObject({ id: 'hot-1', status: 'applied' });
      const first = await pull(B);
      expect(first.lists).toEqual([expect.objectContaining({ id: 'hot-1', deleted: false, list: expect.objectContaining({ name: 'Stolen vehicles' }) })]);
      // B edits later; A's older edit (made offline) is answered with B's version.
      expect((await call('PUT', '/api/lists/hot-1', { ...B, body: { list: hot('hot-1', t(9), 'Stolen vehicles (Dec)') } })).json.status).toBe('applied');
      const stale = await call('PUT', '/api/lists/hot-1', { ...A, body: { list: hot('hot-1', t(8, 30), 'Older') } });
      expect(stale.json).toMatchObject({ status: 'stale', current: { id: 'hot-1', list: { name: 'Stolen vehicles (Dec)' } } });
      const next = await pull(A, first.cursor);
      expect(next.lists.map((l: { list: { name: string } }) => l.list.name)).toEqual(['Stolen vehicles (Dec)']);
      // Deleted on A: B pulls the deletion; an edit made before it does not bring the list back.
      expect((await call('PUT', '/api/lists/hot-1', { ...A, body: { deleted: { at: t(10) } } })).json.status).toBe('applied');
      expect((await pull(B, next.cursor)).lists).toEqual([expect.objectContaining({ id: 'hot-1', deleted: true })]);
      expect((await call('PUT', '/api/lists/hot-1', { ...B, body: { list: hot('hot-1', t(9, 30)) } })).json).toMatchObject({ status: 'stale', current: { deleted: true } });
      // Bad input.
      expect((await call('PUT', '/api/lists/hot-2', { ...A, body: { list: { ...hot('hot-3', t(8)) } } })).status).toBe(400);
      expect((await call('PUT', '/api/lists/hot-2', { ...A, body: { list: { ...hot('hot-2', t(8)), type: 'bogus' } } })).status).toBe(400);
      expect((await call('GET', '/api/lists?after=-1', A)).status).toBe(400);
    });

    it('a console publication is stamped after the version it replaces, even from a handset clock that runs ahead', async () => {
      const ahead = Date.now() + 60_000;
      expect((await call('PUT', '/api/lists/hot-fast', { ...A, body: { list: hot('hot-fast', ahead, 'From a fast handset') } })).json.status).toBe('applied');
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [hot('hot-fast', t(8), 'Published')] } })).json).toEqual({ published: 1 });
      // B still holds the fast handset's version: sending it again does not undo the publication.
      const again = await call('PUT', '/api/lists/hot-fast', { ...B, body: { list: hot('hot-fast', ahead, 'From a fast handset') } });
      expect(again.json).toMatchObject({ status: 'stale', current: { list: { name: 'Published', source: { origin: 'system' } } } });
      expect(again.json.current.updatedAt).toBeGreaterThan(ahead);
    });

    it('a system inventory retry leaves existing extents and deleted lists alone', async () => {
      const publish = (lists: Record<string, unknown>[], addOnly = false) =>
        call('POST', '/api/console/lists/publish', { staff: sup, body: { lists, addOnly } });
      const placeholder = { id: 'com-21649-north', externalId: 'com-21649:north:all', type: 'timed', name: 'Inventory', updatedAt: t(8), restrictions: [] };
      const confirmed = { ...placeholder, id: 'existing-melbourne-list', name: 'Verified north kerb', restrictions: [{ code: '1P' }] };
      const other = { ...placeholder, id: 'com-21649-south', externalId: 'com-21649:south:all' };
      expect((await publish([confirmed])).json).toEqual({ published: 1 });
      expect((await publish([placeholder, other], true)).json).toEqual({ published: 1 });
      expect((await publish([placeholder, other], true)).json).toEqual({ published: 0 });
      expect((await call('POST', `/api/console/lists/${other.id}/delete`, { staff: sup })).status).toBe(200);
      expect((await publish([other], true)).json).toEqual({ published: 0 });
      expect((await pull(B)).lists).toContainEqual(expect.objectContaining({ id: confirmed.id, list: expect.objectContaining({ restrictions: [{ code: '1P' }] }) }));
    });

    it('a kerb deleted under another list ID is not republished by an inventory retry (PR #30 review)', async () => {
      const publish = (lists: Record<string, unknown>[], addOnly = false) =>
        call('POST', '/api/console/lists/publish', { staff: sup, body: { lists, addOnly } });
      const inventory = { id: 'com-30001-east', externalId: 'com-30001:east:all', type: 'timed', name: 'Inventory', updatedAt: t(8), restrictions: [] };
      const existing = { ...inventory, id: 'kerb-entered-by-hand', name: 'Hand-entered east kerb', restrictions: [{ code: '2P' }] };
      expect((await publish([existing])).json).toEqual({ published: 1 });
      expect((await publish([inventory], true)).json).toEqual({ published: 0 });
      // The manager removes the kerb on purpose: a retry must not bring it back under the inventory's ID.
      expect((await call('POST', `/api/console/lists/${existing.id}/delete`, { staff: sup })).status).toBe(200);
      expect((await publish([inventory], true)).json).toEqual({ published: 0 });
      expect((await pull(B)).lists.some((l: { id: string; list: unknown }) => l.id === inventory.id && l.list)).toBe(false);
    });

    it('review F5: the console gets every list in stable pages by id, past 5,000', async () => {
      const before = Number((await db.query<{ n: string }>('select count(*) n from lists where deleted_at is null')).rows[0]!.n);
      await db.query(
        `insert into lists (id, type, source, body, updated_at, change_no)
         select 'cap-' || lpad(g::text, 5, '0'), 'hot', 'system', jsonb_build_object('name', 'CAP SAME NAME ' || g, 'entries', '[]'::jsonb), now(), 0
         from generate_series(1, $1) g on conflict (id) do nothing`, [5001 - before + 2]);
      // Two of them share a name with the last list (they land on different pages): still found as duplicates.
      await db.query("update lists set body = jsonb_set(body, '{name}', '\"CAP DUP\"') where id in ('cap-00001', (select max(id) from lists where id like 'cap-%'))");
      try {
        const first = (await call('GET', '/api/console/lists', { staff: sup })).json;
        expect(first).toMatchObject({ total: 5003, truncated: true });
        expect(first.lists).toHaveLength(5000);
        const ids = first.lists.map((l: { id: string }) => l.id);
        expect(ids).toEqual([...ids].sort());
        expect(first.next).toBe(ids[4999]);
        expect(first.nameDuplicates.some((g: { ids: string[] }) => g.ids.includes('cap-00001') && g.ids.length === 2)).toBe(true);
        const second = (await call('GET', `/api/console/lists?after=${encodeURIComponent(first.next)}`, { staff: sup })).json;
        expect(second).toMatchObject({ truncated: false, nameDuplicates: [] });
        expect(second.next).toBeUndefined();
        expect(second.lists).toHaveLength(3);
        const all = [...ids, ...second.lists.map((l: { id: string }) => l.id)];
        expect(new Set(all).size).toBe(5003);
      } finally {
        await db.query("delete from lists where id like 'cap-%'");
      }
    });

    it('owner 18/12/2026: a system list\'s author is "system"; who did it stays in the audit log', async () => {
      const author = async (id: string) => (await db.query<{ updated_by: string }>('select updated_by from lists where id = $1', [id])).rows[0]?.updated_by;
      const permits = (id: string, name: string, plates: string[]) => ({ ...hot(id, t(8), name), type: 'allow', entries: plates.map((plate) => ({ plate })) });
      // A handset pushing a system list (development mode) records "system"; its own list keeps the officer.
      expect((await call('PUT', '/api/lists/author-hot', { ...A, body: { list: hot('author-hot', t(8)) } })).json.status).toBe('applied');
      expect(await author('author-hot')).toBe('system');
      expect((await call('PUT', '/api/lists/author-own', { ...A, body: { list: hot('author-own', t(8), 'My chalking', 'officer') } })).json.status).toBe('applied');
      expect(await author('author-own')).toBe('officer 4471');
      // Published, edited, merged and deleted from the console: "system", with the staff member in the audit log.
      const pub = await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [permits('author-a', 'AUTHOR-RPA-1', ['AAA111']), permits('author-b', 'AUTHOR-RPA-2', ['BBB222'])] } });
      expect(pub.json).toEqual({ published: 2 });
      expect(await author('author-a')).toBe('system');
      expect((await db.query("select actor from audit_log where action = 'lists_published' order by id desc limit 1")).rows[0]!.actor).toBe('Sgt Lee (S1)');
      const opened = (await call('GET', '/api/console/lists/author-a', { staff: sup })).json;
      expect(opened.updatedBy).toBe('system');
      const edit = await call('PUT', '/api/console/lists/author-a', { staff: sup, body: { list: { name: 'AUTHOR-RPA-1', notes: 'checked', entries: [{ plate: 'AAA111' }, { plate: 'CCC333' }] }, baseUpdatedAt: opened.updatedAt } });
      expect(edit.status).toBe(200);
      expect(await author('author-a')).toBe('system');
      await db.query("update lists set body = jsonb_set(body, '{name}', '\"AUTHOR-RPA-01\"') where id = 'author-b'");
      expect((await call('POST', '/api/console/lists/merge', { staff: sup, body: { keepId: 'author-a', ids: ['author-b'] } })).status).toBe(200);
      expect([await author('author-a'), await author('author-b')]).toEqual(['system', 'system']);
      expect((await db.query("select actor from audit_log where action = 'lists_merged' order by id desc limit 1")).rows[0]!.actor).toBe('Sgt Lee (S1)');
      expect((await call('POST', '/api/console/lists/author-hot/delete', { staff: sup })).json).toEqual({ id: 'author-hot', deleted: true });
      expect(await author('author-hot')).toBe('system');
      // Migration 028 relabels system lists held before this change; an officer's list keeps its author.
      await db.query("update lists set updated_by = 'officer 629' where id in ('author-a', 'author-own')");
      await db.query(readFileSync('server/migrations/028_system_list_author.sql', 'utf8'));
      expect([await author('author-a'), await author('author-own')]).toEqual(['system', 'officer 629']);
      const listed = (await call('GET', '/api/console/lists', { staff: sup })).json.lists;
      expect(listed).toContainEqual(expect.objectContaining({ id: 'author-a', updatedBy: 'system' }));
    });

    it('enforcementmaps: system lists come from the console only; officer lists stay with their officer', async () => {
      const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, listMode: 'enforcementmaps' });
      const enforce = createServer((req, res) => void handler(req, res));
      await new Promise<void>((r) => enforce.listen(0, r));
      const root = base;
      base = `http://127.0.0.1:${(enforce.address() as AddressInfo).port}`;
      try {
        const start = (await pull(A)).cursor;
        expect((await call('PUT', '/api/lists/hot-sys', { ...A, body: { list: hot('hot-sys', t(11)) } })).json).toMatchObject({ error: 'system_list' });
        expect((await call('POST', '/api/console/lists/publish', { staff: 'D1', body: { lists: [hot('hot-sys', t(11))] } })).status).toBe(403);
        expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [hot('hot-sys', t(11))], from: 'hot-dec.json' } })).json).toEqual({ published: 1 });
        // A handset cannot change a published list.
        expect((await call('PUT', '/api/lists/hot-sys', { ...A, body: { list: hot('hot-sys', t(12), 'Mine', 'officer') } })).json).toMatchObject({ error: 'system_list' });
        expect((await call('PUT', '/api/lists/off-a', { ...A, body: { list: hot('off-a', t(11), 'A chalking', 'officer') } })).json.status).toBe('applied');
        expect((await call('PUT', '/api/lists/off-a', { ...B, body: { list: hot('off-a', t(12), 'B took it', 'officer') } })).json).toMatchObject({ error: 'not_yours' });
        // B sees the published list, not A's own; A (on any handset) sees both.
        expect((await pull(B, start)).lists.map((l: { id: string }) => l.id)).toEqual(['hot-sys']);
        const newHandsetA = await approved('4471');
        expect((await pull(newHandsetA, start)).lists.map((l: { id: string }) => l.id)).toEqual(['hot-sys', 'off-a']);
        const consoleLists = await call('GET', '/api/console/lists', { staff: 'D1' });
        expect(consoleLists.json.lists).toContainEqual(expect.objectContaining({ id: 'hot-sys', source: 'system', name: 'Stolen vehicles', entries: 0, updatedBy: 'system' }));
        expect(consoleLists.json.lists).toContainEqual(expect.objectContaining({ id: 'off-a', source: 'officer', ownerOfficer: '4471' }));
        expect((await call('POST', '/api/console/lists/hot-sys/delete', { staff: sup })).json).toEqual({ id: 'hot-sys', deleted: true });
        expect((await call('POST', '/api/console/lists/hot-sys/delete', { staff: sup })).status).toBe(404);
        expect((await pull(B, start)).lists).toContainEqual(expect.objectContaining({ id: 'hot-sys', deleted: true }));
      } finally {
        base = root;
        await new Promise((r) => enforce.close(r));
      }
    });

    it('decision 3c: with handset sign-in on, lists come from the console only and handset lists stay on the handset', async () => {
      // listMode development is overridden: the EnforcementMAPS rules apply once lists are local.
      const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, listMode: 'development', listsLocal: true });
      let signedInAs = '';
      const local = createServer((req, res) => {
        if (signedInAs && !req.headers['x-staff-id']) attachPrincipal(req, { userId: '00000000-0000-4000-8000-000000004471', contextId: 'c', name: 'Officer', officerNumber: signedInAs, role: 'OFFICER' });
        void handler(req, res);
      });
      await new Promise<void>((r) => local.listen(0, r));
      const root = base;
      base = `http://127.0.0.1:${(local.address() as AddressInfo).port}`;
      try {
        expect((await call('GET', '/api/devices/me')).json).toMatchObject({ listMode: 'enforcementmaps', listsLocal: true });
        // Signed out: the handset reads and sends nothing (Codex review 26/12/2026).
        for (const path of ['/api/lists?after=0', '/api/tags?after=0', '/api/updates?cursor=0', '/api/hot-profile?plate=ZQF907', '/api/plate-history?plate=ZQF907']) {
          expect([path, (await call('GET', path, A)).json.error]).toEqual([path, 'sign_in']);
        }
        signedInAs = '4471';
        const start = (await pull(A)).cursor;
        // Any handset write is refused: an officer's new list, an edit, a deletion.
        for (const body of [{ list: hot('local-a', t(21), 'A chalking', 'officer') }, { list: hot('local-sys', t(21)) }, { deleted: { at: t(21) } }]) {
          const res = await call('PUT', '/api/lists/local-a', { ...A, body });
          expect(res.status).toBe(403);
          expect(res.json).toMatchObject({ error: 'lists_local' });
        }
        expect((await call('GET', '/api/console/lists', { staff: sup })).json.lists).not.toContainEqual(expect.objectContaining({ id: 'local-a' }));
        // Published from the console, it reaches every handset.
        expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [hot('local-sys', t(22), 'Console published')], from: 'local.json' } })).json).toEqual({ published: 1 });
        const pulled = await pull(B, start);
        expect(pulled.listsLocal).toBe(true);
        expect(pulled.lists.map((l: { id: string }) => l.id)).toEqual(['local-sys']);
      } finally {
        base = root;
        await new Promise((r) => local.close(r));
      }
    });

    it('review R3: health reports the last watchdog pass and says when it is stale', async () => {
      let state = { lastPassAt: null as number | null, lastErrorAt: null as number | null, lastError: null as string | null };
      const clock = Date.parse('2026-12-22T01:00:00Z');
      const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, now: () => clock, watchdog: () => state });
      const testServer = createServer((req, res) => void handler(req, res));
      await new Promise<void>((r) => testServer.listen(0, r));
      const root = base;
      base = `http://127.0.0.1:${(testServer.address() as AddressInfo).port}`;
      try {
        expect((await call('GET', '/api/health', { device: false })).json.watchdog).toEqual({ lastPassAt: null, stale: true, lastError: null, lastErrorAt: null });
        state = { lastPassAt: clock - 5_000, lastErrorAt: null, lastError: null };
        expect((await call('GET', '/api/health', { device: false })).json.watchdog).toMatchObject({ lastPassAt: '2026-12-22T00:59:55.000Z', stale: false });
        state = { lastPassAt: clock - 61_000, lastErrorAt: clock - 61_000, lastError: 'alert x: boom' };
        expect((await call('GET', '/api/health', { device: false })).json).toMatchObject({ ok: true, watchdog: { stale: true, lastError: 'watchdog_error' } }); // the detail, with its IDs, stays in the log (PW12)
      } finally {
        base = root;
        await new Promise((r) => testServer.close(r));
      }
    });

    it('test issue mode (owner 15/12/2026): health lists test-issues only when it is on', async () => {
      const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', now: () => t(9), safety: SAFETY, testIssues: true }); // the notices' day: one older than 35 days is refused
      const testServer = createServer((req, res) => void handler(req, res));
      await new Promise<void>((r) => testServer.listen(0, r));
      const root = base;
      base = `http://127.0.0.1:${(testServer.address() as AddressInfo).port}`;
      try {
        expect((await call('GET', '/api/health', { device: false })).json.features).toContain('test-issues');
        expect((await call('GET', '/api/console/me', { staff: sup })).json).toMatchObject({ testIssues: true, timeZone: 'Australia/Melbourne' });
        // Review R07/R08: a test notice is acted on here (a simulated payment closes it); a notice not
        // signed as a test is of unknown class on a test server, and nothing is done with it.
        const testNotice = await issue702({ test: true });
        const unsigned = await issue702();
        const detail = async (n: string) => (await call('GET', `/api/console/infringements/${n}`, { staff: sup })).json.infringement;
        expect(await detail(testNotice)).toMatchObject({ caseClass: 'test', status: 'issued' });
        expect(await detail(unsigned)).toMatchObject({ caseClass: 'unknown', status: 'issued' });
        const before = (await call('GET', '/api/console/analytics/offences', { staff: sup })).json;
        expect(before.caseClass).toBe('test');
        expect((before.byCode as { n: number }[]).reduce((a, x) => a + x.n, 0)).toBe(1);
        expect((await call('POST', `/api/console/infringements/${testNotice}/payment`, { staff: 'CL1' })).json).toEqual({ status: 'paid' });
        const refused = await call('POST', `/api/console/infringements/${unsigned}/payment`, { staff: 'CL1' });
        expect([refused.status, refused.json.error]).toEqual([409, 'case_class']);
        expect(await detail(unsigned)).toMatchObject({ status: 'issued' });
        const audit = await db.query("select data from audit_log where action = 'payment_recorded' and entity_id = $1", [testNotice]);
        expect(audit.rows[0]!.data).toEqual({ simulated: true });
      } finally {
        base = root;
        await new Promise((r) => testServer.close(r));
      }
      expect((await call('GET', '/api/health', { device: false })).json.features).not.toContain('test-issues');
    });

    it('console Lists (owner 16/12/2026): kerb summary for search and filters; many lists deleted at once, checked first', async () => {
      const seed = JSON.parse(readFileSync(new URL('../datasets/dev-seed/platewatch-dev-seed.backup.json', import.meta.url), 'utf8')) as { lists: { id: string; type: string; externalId?: string }[] };
      const kerb = seed.lists.find((l) => l.type === 'timed' && l.externalId?.startsWith('copp-'))! as Record<string, unknown>;
      const a = { ...kerb, id: 'cleanup-a', name: 'Cleanup kerb A', payment: { easyPark: [], payStay: [{ zone: '33882135' }], meters: [{ id: 'STP8', easyPark: [], payStay: ['33882135'] }] }, patrolZone: '2', rpa: '9', acceptedAreas: ['10', '9B'],
        restrictions: [{ id: 'r1', code: '2P', limitMinutes: 120, graceMinutes: 0, days: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '18:00', allDay: false, description: '' }] };
      const b = { ...kerb, id: 'cleanup-b', name: 'Cleanup kerb B (copy)' };
      // Owner 18/12/2026: a kerb's published map position is kept as sent and flagged in the summary.
      const pts = [{ lat: -37.8312, lng: 144.9581 }, { lat: -37.8318, lng: 144.9562 }];
      const placed = { ...kerb, id: 'cleanup-placed', name: 'Cleanup kerb placed', segment: { ...(kerb.segment as object), points: pts } };
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [a, b, placed] } })).json).toMatchObject({ published: 3 });
      const summary = (await call('GET', '/api/console/lists', { staff: sup })).json.lists as Record<string, any>[];
      expect(summary.find((l) => l.id === 'cleanup-placed')!.segment.placed).toBe(true);
      expect(summary.find((l) => l.id === 'cleanup-a')!.segment.placed).toBe(false);
      expect((await call('GET', '/api/console/lists/cleanup-placed', { staff: sup })).json.list.segment.points).toEqual(pts);
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-placed'] } })).status).toBe(200);
      const got = (await call('GET', '/api/console/lists', { staff: sup })).json.lists as Record<string, any>[];
      const ga = got.find((l) => l.id === 'cleanup-a')!;
      expect(ga).toMatchObject({ patrolZone: '2', rpa: '9', acceptedAreas: ['10', '9B'], payStay: ['33882135'], meters: ['STP8'], codes: ['2P'], externalId: kerb.externalId });
      // WS7: the other accepted areas are listed for the RPA filter; a kerb without them has none.
      expect(got.find((l) => l.id === 'cleanup-b')).not.toHaveProperty('acceptedAreas');
      expect(ga.segment).toMatchObject({ street: (kerb.segment as { street: string }).street });
      expect(got.find((l) => l.id === 'cleanup-b')!.segment).toEqual(ga.segment);
      expect(got.find((l) => l.id === 'cleanup-placed')).toBeUndefined();
      // Officers cannot; a check deletes nothing and names what would go.
      expect((await call('POST', '/api/console/lists/delete', { staff: 'O4471', body: { ids: ['cleanup-a'] } })).status).toBe(403);
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: [] } })).status).toBe(400);
      const chk = await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-b', 'cleanup-a', 'no-such-list'], checkOnly: true } });
      expect(chk.json).toMatchObject({ found: 2, missing: 1, scannedToday: 0 });
      expect(chk.json.lastScanAt).toBeUndefined();
      // A list scanned today (since local midnight) is named: officers may have timings running on it.
      const { image: _ia, thumb: _ta, ...today } = scan('sCleanA', t(8, 30), { listId: 'cleanup-a', observationId: null });
      const { image: _ib, thumb: _tb, ...yesterday } = scan('sCleanB', t(8, 30) - 24 * 3600_000, { listId: 'cleanup-b', observationId: null });
      expect((await call('POST', '/api/sync', { body: { scans: [today, yesterday], observations: [] } })).json).toMatchObject({ accepted: { scans: ['sCleanA', 'sCleanB'] } });
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-b', 'cleanup-a'], checkOnly: true } })).json)
        .toMatchObject({ found: 2, scannedToday: 1, lastScanAt: t(8, 30) });
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-b'], checkOnly: true } })).json).toMatchObject({ scannedToday: 0 });
      expect(chk.json.lists.map((l: { name: string }) => l.name).sort()).toEqual(['Cleanup kerb A', 'Cleanup kerb B (copy)']);
      expect((await call('GET', '/api/console/lists', { staff: sup })).json.lists.filter((l: { id: string }) => l.id.startsWith('cleanup-'))).toHaveLength(2);
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-b', 'no-such-list'], reason: 'Duplicate' } })).json).toEqual({ deleted: 1, missing: 1 });
      expect((await call('POST', '/api/console/lists/delete', { staff: sup, body: { ids: ['cleanup-b'] } })).json).toEqual({ deleted: 0, missing: 1 });
      const left = (await call('GET', '/api/console/lists', { staff: sup })).json.lists.map((l: { id: string }) => l.id);
      expect(left).toContain('cleanup-a');
      expect(left).not.toContain('cleanup-b');
      // Handsets get the deletion at their next sync.
      let after = 0; const synced: { id: string; deleted?: boolean }[] = [];
      for (;;) { const page = (await call('GET', `/api/lists?after=${after}`, A)).json; synced.push(...page.lists); after = page.cursor; if (!page.more) break; }
      expect(synced.filter((l) => l.id === 'cleanup-b').at(-1)).toMatchObject({ deleted: true });
      const audit = await db.query(`select action, data from audit_log where action = 'lists_deleted' order by at desc limit 1`);
      expect(audit.rows[0]).toMatchObject({ action: 'lists_deleted', data: { count: 1, missing: 1, reason: 'Duplicate' } });
    });

    it('console list editing (owner 18/12/2026): open a permit list, add, change and delete entries; one entry per plate; stale edits refused', async () => {
      const ent = (id: string, plate: string, addedAt: number, more: Record<string, unknown> = {}) => ({ id, plate, key: plate, label: '', permitNo: '', validFrom: '', validTo: '', addedAt, ...more });
      const allow = (id: string, name: string, entries: unknown[]) => ({ id, type: 'allow', name, notes: '', createdAt: t(7), updatedAt: t(8), entries, source: { origin: 'system', importedFrom: 'rpa.json', importedAt: t(7) } });
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('edit-rpa-3', 'EDIT-RPA-3', [ent('e1', 'AAA111', t(7), { permitNo: 'RPA-2026-0001' }), ent('e2', 'BBB222', t(7))]), allow('edit-rpa-4', 'EDIT-RPA-4', [])] } })).json).toEqual({ published: 2 });
      expect((await call('GET', '/api/console/lists/no-such-list', { staff: sup })).status).toBe(404);
      const opened = (await call('GET', '/api/console/lists/edit-rpa-3', { staff: sup })).json;
      expect(opened).toMatchObject({ id: 'edit-rpa-3', type: 'allow', source: 'system', editable: true, repeated: [], list: { name: 'EDIT-RPA-3', entries: [{ plate: 'AAA111' }, { plate: 'BBB222' }] } });
      expect((await call('GET', '/api/console/lists/edit-rpa-3', { staff: 'D1' })).json.editable).toBe(false);
      const base = opened.updatedAt as number;
      const entries = opened.list.entries as Record<string, unknown>[];
      const save = (body: Record<string, unknown>, staff = sup) => call('PUT', '/api/console/lists/edit-rpa-3', { staff, body: { baseUpdatedAt: base, ...body } });
      const edited = [{ ...entries[0], label: 'Flat 2', validFrom: '2026-01-01', validTo: '2026-12-31' }, { plate: 'ccc 333', permitNo: 'RPA-2026-0042' }];
      // Officers and dispatch cannot; bad input is refused.
      expect((await save({ list: { name: 'EDIT-RPA-3', entries: edited } }, 'O4471')).status).toBe(403);
      expect((await save({ list: { name: '', entries: edited } })).status).toBe(400);
      expect((await save({ list: { name: 'EDIT-RPA-3', entries: [{ plate: '' }] } })).status).toBe(400);
      expect((await save({ list: { name: 'EDIT-RPA-3', entries: [{ plate: 'DDD444', validFrom: '2026-02-30' }] } })).status).toBe(400);
      expect((await save({ list: { name: 'EDIT-RPA-3', entries: [{ plate: 'DDD444', validFrom: '2026-03-01', validTo: '2026-02-01' }] } })).status).toBe(400);
      // A plate entered twice: refused until the editor agrees to keep one entry per plate.
      const twice = await save({ list: { name: 'EDIT-RPA-3', entries: [...edited, { plate: 'AAA 111', label: 'Duplicate' }] } });
      expect(twice.status).toBe(409);
      expect(twice.json).toMatchObject({ error: 'duplicate_entries', details: { repeated: [{ plate: 'AAA111', count: 2 }], removed: 1 } });
      // Renamed onto another list's name: merge instead.
      const clash = await save({ list: { name: 'edit rpa 04', entries: edited } });
      expect(clash.json).toMatchObject({ error: 'duplicate_name', details: { lists: [{ id: 'edit-rpa-4', name: 'EDIT-RPA-4' }] } });
      // Saved: one changed, one added (plate normalised, permit types from the number), one deleted.
      const ok = await save({ list: { name: 'EDIT-RPA-3', notes: 'Checked 18/12', entries: edited } });
      expect(ok.json).toMatchObject({ id: 'edit-rpa-3', entries: 2, added: 1, changed: 1, removed: 1, merged: 0 });
      const after = (await call('GET', '/api/console/lists/edit-rpa-3', { staff: sup })).json;
      expect(after.list.notes).toBe('Checked 18/12');
      expect(after.list.entries).toEqual([
        expect.objectContaining({ id: 'e1', plate: 'AAA111', key: 'AAA111', label: 'Flat 2', permitNo: 'RPA-2026-0001', validFrom: '2026-01-01', validTo: '2026-12-31' }),
        expect.objectContaining({ plate: 'CCC333', key: 'CCC333', permitNo: 'RPA-2026-0042', permitTypes: ['RPA'], id: expect.stringMatching(/^e-/) }),
      ]);
      expect(after.list.source).toMatchObject({ origin: 'system' });
      // The version it was edited from is gone: a second save from the old copy is refused.
      const stale = await save({ list: { name: 'EDIT-RPA-3', entries: [] } });
      expect(stale.json).toMatchObject({ error: 'changed' });
      // With dedupe, the repeat is merged into one entry.
      const deduped = await call('PUT', '/api/console/lists/edit-rpa-3', { staff: sup, body: { baseUpdatedAt: after.updatedAt, dedupe: true, list: { name: 'EDIT-RPA-3', entries: [...after.list.entries, { plate: 'aaa111', colour: 'Red', addedAt: Date.now() }] } } });
      expect(deduped.json).toMatchObject({ entries: 2, merged: 1 });
      const final = (await call('GET', '/api/console/lists/edit-rpa-3', { staff: sup })).json.list.entries as Record<string, unknown>[];
      expect(final.find((x) => x.plate === 'AAA111')).toMatchObject({ colour: 'Red', permitNo: 'RPA-2026-0001', label: 'Flat 2' });
      // Handsets pull the edited list.
      let cursor = 0; const seen: { id: string; list?: { entries: unknown[] } }[] = [];
      for (;;) { const p = await pull(A, cursor); seen.push(...p.lists); cursor = p.cursor; if (!p.more) break; }
      expect(seen.filter((l) => l.id === 'edit-rpa-3').at(-1)!.list!.entries).toHaveLength(2);
      const audit = await db.query(`select data from audit_log where action = 'list_edited' and entity_id = 'edit-rpa-3' order by at`);
      expect(audit.rows.map((r) => r.data)).toEqual([
        expect.objectContaining({ added: 1, changed: 1, removed: 1, entries: 2 }),
        expect.objectContaining({ duplicatesMerged: 1, entries: 2 }),
      ]);
    });

    it('duplicate list names (owner 18/12/2026): flagged, merged on request, and never published as a second list', async () => {
      const ent = (id: string, plate: string, addedAt: number, more: Record<string, unknown> = {}) => ({ id, plate, key: plate, label: '', permitNo: '', validFrom: '', validTo: '', addedAt, ...more });
      const allow = (id: string, name: string, entries: unknown[], origin: 'system' | 'officer' = 'system') => ({ id, type: 'allow', name, notes: `notes ${id}`, createdAt: t(7), updatedAt: t(8), entries, source: origin === 'system' ? { origin, importedFrom: 'rpa.json', importedAt: t(7) } : { origin, serviceDay: '2026-11-21' } });
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('dup-rpa-9', 'DUP-RPA-9', [ent('a1', 'ABC123', t(7), { permitNo: 'RPA-2026-0009' }), ent('a2', 'DEF456', t(7))])] } })).json).toEqual({ published: 1 });
      // A second copy under a zero-padded name arrives from a handset (development: handsets may create lists).
      expect((await call('PUT', '/api/lists/dup-rpa-09', { ...A, body: { list: { ...allow('dup-rpa-09', 'DUP-RPA-09', [ent('b1', 'ABC123', t(9), { label: 'Unit 4' }), ent('b2', 'GHI789', t(9))]), updatedAt: t(9) } } })).json.status).toBe('applied');
      const summary = (await call('GET', '/api/console/lists', { staff: sup })).json;
      expect(summary.nameDuplicates).toContainEqual({ type: 'allow', key: 'dup rpa 9', ids: expect.arrayContaining(['dup-rpa-9', 'dup-rpa-09']) });
      // Merge: checked first (nothing changes), then done.
      expect((await call('POST', '/api/console/lists/merge', { staff: 'O4471', body: { keepId: 'dup-rpa-9', ids: ['dup-rpa-09'] } })).status).toBe(403);
      expect((await call('POST', '/api/console/lists/merge', { staff: sup, body: { keepId: 'dup-rpa-9', ids: [] } })).status).toBe(400);
      const chk = (await call('POST', '/api/console/lists/merge', { staff: sup, body: { keepId: 'dup-rpa-9', ids: ['dup-rpa-09'], checkOnly: true } })).json;
      expect(chk).toMatchObject({ keep: { id: 'dup-rpa-9', entries: 2 }, merging: [{ id: 'dup-rpa-09', entries: 2 }], entries: 3, duplicatesRemoved: 1, repeated: [{ plate: 'ABC123', count: 2 }], conflicts: [], scannedToday: 0 });
      expect((await call('GET', '/api/console/lists/dup-rpa-09', { staff: sup })).status).toBe(200);
      const done = (await call('POST', '/api/console/lists/merge', { staff: sup, body: { keepId: 'dup-rpa-9', ids: ['dup-rpa-09'] } })).json;
      expect(done).toEqual({ keepId: 'dup-rpa-9', merged: 1, entries: 3, duplicatesRemoved: 1, conflicts: 0 });
      const kept = (await call('GET', '/api/console/lists/dup-rpa-9', { staff: sup })).json.list;
      // The kept list's entries first, then the other list's new plates.
      expect(kept.entries.map((e: { plate: string }) => e.plate)).toEqual(['ABC123', 'DEF456', 'GHI789']);
      expect(kept.entries.find((e: { plate: string }) => e.plate === 'ABC123')).toMatchObject({ id: 'b1', label: 'Unit 4', permitNo: 'RPA-2026-0009' });
      expect(kept.notes).toBe('notes dup-rpa-9\nnotes dup-rpa-09');
      expect((await call('GET', '/api/console/lists/dup-rpa-09', { staff: sup })).status).toBe(404);
      expect((await call('GET', '/api/console/lists', { staff: sup })).json.nameDuplicates.filter((g: { key: string }) => g.key === 'dup rpa 9')).toEqual([]);
      const audit = await db.query(`select data from audit_log where action = 'lists_merged' and entity_id = 'dup-rpa-9'`);
      expect(audit.rows[0]!.data).toMatchObject({ entries: 3, duplicatesRemoved: 1, removedLists: [{ id: 'dup-rpa-09', name: 'DUP-RPA-09', entries: [{ plate: 'ABC123' }, { plate: 'GHI789' }] }] });
      let cursor = 0; const seen: { id: string; deleted: boolean }[] = [];
      for (;;) { const p = await pull(B, cursor); seen.push(...p.lists); cursor = p.cursor; if (!p.more) break; }
      expect(seen.filter((l) => l.id === 'dup-rpa-09').at(-1)).toMatchObject({ deleted: true });
      // A file holding the same list under a third spelling: reported by the check, refused without merging.
      const file = [allow('dup-rpa-009', 'dup rpa 009', [ent('c1', 'ABC123', t(6), { permitNo: 'RPA-2026-0999' }), ent('c2', 'JKL012', t(6))]), allow('dup-other', 'DUP-OTHER', [])];
      const check = (await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: file, checkOnly: true } })).json;
      expect(check).toMatchObject({ checked: 2, duplicates: { count: 1, groups: [{ type: 'allow', incoming: [{ id: 'dup-rpa-009', entries: 2 }], held: [{ id: 'dup-rpa-9', entries: 3 }] }] } });
      const refused = await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: file } });
      expect(refused.status).toBe(409);
      expect(refused.json).toMatchObject({ error: 'duplicate_names', details: { count: 1 } });
      expect((await call('GET', '/api/console/lists/dup-other', { staff: sup })).status).toBe(404);
      // Merged on publish: the held list keeps its ID; the file's entry wins where they disagree.
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: file, mergeDuplicates: true } })).json).toEqual({ published: 2, mergedDuplicates: 1 });
      const merged = (await call('GET', '/api/console/lists/dup-rpa-9', { staff: sup })).json.list;
      expect(merged.entries.map((e: { plate: string }) => e.plate).sort()).toEqual(['ABC123', 'DEF456', 'GHI789', 'JKL012']);
      expect(merged.entries.find((e: { plate: string }) => e.plate === 'ABC123')).toMatchObject({ permitNo: 'RPA-2026-0999' });
      expect(merged.source).toMatchObject({ origin: 'system' });
      expect((await call('GET', '/api/console/lists/dup-rpa-009', { staff: sup })).status).toBe(404);
      // Re-publishing a list under its own ID is no duplicate; two copies in one file are.
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('dup-rpa-9', 'DUP-RPA-9', merged.entries)], checkOnly: true } })).json.duplicates).toBeUndefined();
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('twin-1', 'TWIN 1', []), allow('twin-01', 'TWIN 01', [])], checkOnly: true } })).json.duplicates).toMatchObject({ count: 1 });
      // A file that renames held lists is judged by their new names: swapping two names is no duplicate (Codex review, PR #106).
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('swap-a', 'SWAP X', [ent('s1', 'SWP001', t(6))]), allow('swap-b', 'SWAP Y', [ent('s2', 'SWP002', t(6))])] } })).json).toEqual({ published: 2 });
      const swapped = [allow('swap-a', 'SWAP Y', [ent('s1', 'SWP001', t(6))]), allow('swap-b', 'SWAP X', [ent('s2', 'SWP002', t(6))])];
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: swapped, checkOnly: true } })).json.duplicates).toBeUndefined();
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: swapped } })).json).toEqual({ published: 2 });
      expect((await call('GET', '/api/console/lists/swap-a', { staff: sup })).json.list).toMatchObject({ name: 'SWAP Y', entries: [{ plate: 'SWP001' }] });
      expect((await call('GET', '/api/console/lists/swap-b', { staff: sup })).json.list).toMatchObject({ name: 'SWAP X', entries: [{ plate: 'SWP002' }] });
      // A renamed list that lands on a held list's name is still a duplicate.
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [allow('swap-a', 'swap_x', [])], checkOnly: true } })).json.duplicates)
        .toMatchObject({ count: 1, groups: [{ incoming: [{ id: 'swap-a' }], held: [{ id: 'swap-b' }] }] });
      // Codex review of #108: an add-only publish skips a held list, which keeps its stored name, so a new
      // list taking that name is still a duplicate even when the file renames the held one.
      const addOnly = [allow('swap-a', 'SWAP RENAMED', []), allow('swap-new', 'SWAP Y', [])];
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: addOnly, addOnly: true, checkOnly: true } })).json.duplicates)
        .toMatchObject({ count: 1, groups: [{ incoming: [{ id: 'swap-new' }], held: [{ id: 'swap-a' }] }] });
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: addOnly, addOnly: true } })).status).toBe(409);
      // Without add-only, the rename is written, so the new list's name is free.
      expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: addOnly, checkOnly: true } })).json.duplicates).toBeUndefined();
    });

    it('council guard (CoPP setup): EnforcementMAPS refuses another council\'s lists; development publishes them with a warning', async () => {
      const seed = JSON.parse(readFileSync(new URL('../datasets/dev-seed/platewatch-dev-seed.backup.json', import.meta.url), 'utf8')) as { lists: { id: string; type: string; externalId?: string }[] };
      const copp = seed.lists.find((l) => l.type === 'timed' && l.externalId?.startsWith('copp-'))!;
      const com = { ...copp, id: 'com-guard-kerb', displayId: 'com-20567', externalId: 'com-20567:north:all', name: 'Guard test kerb' };
      // Development (the shared field-test context): published, with a warning naming the CoPP kerb.
      const dev = await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [copp], from: 'guard.json' } });
      expect(dev.json).toMatchObject({ published: 1, warning: { council: 'com', count: 1, lists: [{ id: copp.id, councils: ['copp'] }] } });
      expect((await call('GET', '/api/console/lists', { staff: sup })).json.council).toBe('com');
      const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, listMode: 'enforcementmaps' });
      const enforce = createServer((req, res) => void handler(req, res));
      await new Promise<void>((r) => enforce.listen(0, r));
      const root = base;
      base = `http://127.0.0.1:${(enforce.address() as AddressInfo).port}`;
      try {
        const count = async () => (await call('GET', '/api/console/lists', { staff: sup })).json.lists.length as number;
        const before = await count();
        // A CoPP kerb in a City of Melbourne context: refused, and nothing in the batch is written.
        const refused = await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [com, { ...copp, id: 'copp-guard-2' }] } });
        expect(refused.status).toBe(422);
        expect(refused.json).toMatchObject({ error: 'council', details: { council: 'com', count: 1, lists: [{ id: 'copp-guard-2', councils: ['copp'] }] } });
        expect(refused.json.message).toContain('City of Melbourne');
        expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [{ ...copp, id: 'copp-guard-3' }], checkOnly: true } })).status).toBe(422);
        expect(await count()).toBe(before);
        // A check-only pass of matching lists writes nothing; the publish then takes them.
        expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [com], checkOnly: true } })).json).toEqual({ checked: 1, council: 'com' });
        expect(await count()).toBe(before);
        expect((await call('POST', '/api/console/lists/publish', { staff: sup, body: { lists: [com, hot('hot-guard', t(11))] } })).json).toEqual({ published: 2 });
      } finally {
        base = root;
        await new Promise((r) => enforce.close(r));
      }
    });

    it('tags reach every handset: new, re-confirmed and removed, in change order', async () => {
      const before = (await call('GET', '/api/tags?after=0')).json.cursor;
      await call('PUT', '/api/tags/SHR001', { body: { plate: 'SHR001', kind: 'emergency', createdAt: t(8), confirmedDay: '2026-11-21' } });
      const got = await call('GET', `/api/tags?after=${before}`);
      expect(got.json.tags).toEqual([expect.objectContaining({ key: 'SHR001', kind: 'emergency', createdAt: t(8), removedAt: null })]);
      await call('POST', '/api/console/tags/SHR001/remove', { staff: sup, body: { reason: 'vehicle_sold' } });
      const removed = await call('GET', `/api/tags?after=${got.json.cursor}`);
      expect(removed.json.tags).toEqual([expect.objectContaining({ key: 'SHR001', removedAt: expect.any(Number) })]);
      expect((await call('GET', `/api/tags?after=${removed.json.cursor}`)).json.tags).toEqual([]);
    });
  });
  describe('public notice look-up (owner 16/12/2026)', () => {
    const lookup = (number: string, plate: string, ip = '203.0.113.1', council = 'com') =>
      fetch(`${base}/api/public/${council}/notices/${number}/lookup`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ plate }) })
        .then(async (r) => ({ status: r.status, json: (await r.json()) as Record<string, any> }));
    const webhook = (event: Record<string, unknown>, secret = STRIPE.webhookSecret) => {
      const raw = JSON.stringify(event);
      return settleStripeEvent(Buffer.from(raw), signStripePayload(raw, secret, Date.now()), STRIPE, [{ council: 'com', db }], Date.now());
    };
    const paidEvent = (id: string, session: string, number: string, amount: number, account = 'acct_com') => ({
      id, type: 'checkout.session.completed', account, livemode: false,
      data: { object: { id: session, payment_status: 'paid', amount_total: amount, currency: 'aud', metadata: { council: 'com', number } } },
    });

    it('needs the number and the registration together; every miss gives the same answer', async () => {
      const number = await issue702();
      const right = await lookup(number, 'qxs 987');
      expect(right.status, JSON.stringify(right.json)).toBe(200);
      const misses = [await lookup(number, 'ABC123'), await lookup('9'.repeat(20), 'QXS987'), await lookup(number, 'QXS987', '203.0.113.1', 'pp')];
      expect(misses.map((m) => m.status)).toEqual([404, 404, 404]);
      expect(new Set(misses.map((m) => m.json.message)).size).toBe(1);
      // Wrong registrations for one number are limited, whoever sends them.
      const tries = [];
      for (let i = 0; i < 11; i++) tries.push((await lookup(number, `WRONG${i}`, `198.51.100.${i}`)).status);
      expect(tries.at(-1)).toBe(429);
    });

    it('shows the notice copy, the issue photos and the place, and nothing internal', async () => {
      const number = await issue702();
      const { json } = await lookup(number, 'QXS987');
      expect(json).toMatchObject({ number, offenceCode: '702', status: 'unpaid', payOnline: true, canRequestReview: true, review: null });
      expect(json.penaltyCents).toBeGreaterThan(0);
      expect(json.notice.map((l: { text?: string }) => l.text ?? '').join('\n')).toContain('QXS987');
      expect(json.location.street).toBe('Little Bourke Street');
      expect(json.photos.every((p: { id: string }) => p.id.startsWith('e.') || p.id.startsWith('p.'))).toBe(true);
      const text = JSON.stringify(json);
      for (const internal of ['internalVariant', 'no_payment', 'notes', 'officerNumber', 'evidenceOverride', 'Vehicle drove off']) expect(text).not.toContain(internal);
      // A photo link only works as issued.
      if (json.photos[0]) {
        const forged = json.photos[0].url.replace(/t=\d+\./, 't=9999999999999.');
        expect((await fetch(base + forged)).status).toBe(403);
      }
    });

    it('Pay now: a checkout on the council account for the signed penalty; only a signed webhook marks it paid, once', async () => {
      const number = await issue702();
      const { json: before } = await lookup(number, 'QXS987');
      const res = await fetch(`${base}/api/public/com/notices/${number}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.9' }, body: JSON.stringify({ plate: 'QXS987' }) });
      const out = (await res.json()) as { url: string };
      expect(res.status).toBe(200);
      expect(out.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
      const req = checkouts.at(-1)!;
      expect(req).toMatchObject({ account: 'acct_com', amountCents: before.penaltyCents, number, council: 'com' });
      const session = `cs_test_${checkouts.length}`;
      expect((await lookup(number, 'QXS987')).json.status).toBe('unpaid');

      // Forged, wrong account, wrong amount: no change.
      const raw = JSON.stringify(paidEvent('evt_forged', session, number, before.penaltyCents));
      expect((await settleStripeEvent(Buffer.from(raw), signStripePayload(raw, 'whsec_other', Date.now()), STRIPE, [{ council: 'com', db }], Date.now())).status).toBe(400);
      expect((await webhook(paidEvent('evt_acct', session, number, before.penaltyCents, 'acct_other'))).status).toBe(400);
      expect((await lookup(number, 'QXS987')).json.status).toBe('unpaid');

      expect((await webhook(paidEvent('evt_paid', session, number, before.penaltyCents))).body).toEqual({ state: 'paid' });
      expect((await webhook(paidEvent('evt_paid', session, number, before.penaltyCents))).body).toMatchObject({ replay: true });
      const after = (await lookup(number, 'QXS987')).json;
      expect(after).toMatchObject({ status: 'paid', payOnline: false, canRequestReview: false });
      const events = (await db.query("select action, actor from infringement_events where number = $1 and action = 'payment_recorded'", [number])).rows;
      expect(events).toEqual([{ action: 'payment_recorded', actor: 'Stripe (online)' }]);
      expect((await call('GET', '/api/console/online-payments', { staff: sup })).json.payments.find((p: { number: string }) => p.number === number).status).toBe('paid');
    });

    it('a payment for a notice voided meanwhile is kept for a refund, not applied', async () => {
      const number = await issue702();
      const { json } = await lookup(number, 'QXS987');
      await fetch(`${base}/api/public/com/notices/${number}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' }, body: JSON.stringify({ plate: 'QXS987' }) });
      await db.query("update infringements set status = 'voided' where number = $1", [number]);
      expect((await webhook(paidEvent('evt_void', `cs_test_${checkouts.length}`, number, json.penaltyCents))).body).toEqual({ state: 'refund_required' });
      expect((await db.query('select status from infringements where number = $1', [number])).rows[0].status).toBe('voided');
    });

    it('R07: a notice not of the server\'s mode class is shown but not paid online', async () => {
      const number = await issue702();
      // An unknown class a supervisor decided (an undecided one may be classed operational by itself), and a test notice.
      await db.query("insert into infringement_events (number, actor, actor_role, action, data) values ($1, 'S1', 'supervisor', 'case_classified', $2)", [number, JSON.stringify({ from: 'legacy', to: 'unknown' })]);
      for (const cls of ['unknown', 'test']) {
        await db.query('update infringements set case_class = $2 where number = $1', [number, cls]);
        expect((await lookup(number, 'QXS987', '203.0.113.30')).json).toMatchObject({ status: 'unpaid', payOnline: false });
        const res = await fetch(`${base}/api/public/com/notices/${number}/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.30' }, body: JSON.stringify({ plate: 'QXS987' }) });
        expect(res.status).toBeGreaterThanOrEqual(400);
      }
    });

    it('Review: one open request per notice, shown to the customer and in the console', async () => {
      const number = await issue702();
      const post = (body: Record<string, unknown>) => fetch(`${base}/api/public/com/notices/${number}/review`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' }, body: JSON.stringify({ plate: 'QXS987', ...body }) })
        .then(async (r) => ({ status: r.status, json: (await r.json()) as Record<string, any> }));
      const good = { grounds: 'exceptional_circumstances', explanation: 'I was taken ill and could not return.', name: 'A Driver', email: 'driver@example.com' };
      expect((await post({ ...good, email: 'nope' })).status).toBe(422);
      const first = await post(good);
      expect(first.status, JSON.stringify(first.json)).toBe(200);
      expect(first.json.reference).toMatch(/^RR-\d{4}-\d{6}$/);
      expect((await post(good)).status).toBe(409);
      expect((await lookup(number, 'QXS987')).json).toMatchObject({ status: 'under_review', canRequestReview: false, review: { reference: first.json.reference, status: 'submitted' } });
      const list = (await call('GET', '/api/console/review-requests', { staff: sup })).json.reviews;
      const mine = list.find((r: { number: string }) => r.number === number);
      expect(mine).toMatchObject({ reference: first.json.reference, status: 'submitted', name: 'A Driver' });
      expect((await call('POST', `/api/console/review-requests/${mine.id}/close`, { staff: 'D1', body: { outcome: 'x' } })).status).toBe(403);
      expect((await call('POST', `/api/console/review-requests/${mine.id}/close`, { staff: sup, body: { outcome: 'Upheld: notice stands' } })).status).toBe(200);
      expect((await call('GET', `/api/console/infringements/${number}`, { staff: sup })).json.reviewRequests[0]).toMatchObject({ status: 'closed', outcome: 'Upheld: notice stands' });
    });
  });
});

/**
 * The device's own sync code (outbox, signer, backend client) against the real server: the
 * crash-recovery path, where a number left open mid-wizard must be consumed with a cancel that
 * chains after numbers allocated since.
 */
describe.runIf(!!URL_)('device sync against the backend (PostgreSQL)', () => {
  let db: Db;
  let server: Server;
  let base = '';

  beforeAll(async () => {
    db = createPool(URL_!);
    const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server?.close(r));
    await db?.end();
  });

  it('sends an offline removal before its replacement tag and keeps the new tag after pulling the receipt', async () => {
    const { closeDb, deleteFlag, getFlag, getFlagRemoval, getOutbox, putFlag } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });

    const tag = { key: 'RETAG1', plate: 'RETAG1', kind: 'emergency' as const, createdAt: Date.now() - 60_000, sourceScanId: 'old-scan', confirmedDay: '2026-11-21' };
    await putFlag(tag);
    await backend.syncNow();
    expect(await getOutbox()).toEqual([]);

    await deleteFlag(tag.key, 'not_confirmed');
    const removal = (await getFlagRemoval(tag.key))!;
    await putFlag({ ...tag, kind: 'disability', createdAt: removal.at, sourceScanId: 'new-scan' });
    await backend.syncNow();

    const row = (await db.query('select kind, source_scan_id, removed_at from plate_tags where key = $1', [tag.key])).rows[0];
    expect(row).toEqual({ kind: 'disability', source_scan_id: 'new-scan', removed_at: null });
    const receipts = (await db.query('select removed_at from plate_tag_removal_receipts where key = $1', [tag.key])).rows;
    expect(receipts).toEqual([{ removed_at: new Date(tag.createdAt) }]);
    expect(await getFlag(tag.key)).toMatchObject({ kind: 'disability', createdAt: removal.at + 1 });
    expect(await getFlagRemoval(tag.key)).toBeUndefined();
    expect(await getOutbox()).toEqual([]);
  });

  it('an allocation left open is sent first, then cancelled in chain order after later numbers', async () => {
    const { closeDb } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    const detail = async (n: string) => (await (await fetch(`${base}/api/console/infringements/${n}`, { headers: staff })).json()).infringement;

    // A: allocated two minutes ago, the app closed before Issue or Cancel.
    const a = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sA', now: Date.now() - 120_000 });
    // B: allocated and issued afterwards (its allocation chains on A's).
    const b = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sB' });
    const record = buildIssuedRecord({ number: b.number, handoff: handoff(), values: { offenceCode: '702', notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x' }, issuedAt: toLocalIso(t(8, 26)) });
    await signer.closeNumber(b.number, record);

    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await detail(a.number)).status).toBe('allocated');
    expect((await detail(b.number)).status).toBe('issued');
    // The recovery cancel was signed after B and re-queued; the next sync sends it.
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await detail(a.number)).status).toBe('cancelled');
    // Nothing of the chain is left queued (evidence jobs wait for scans this test never saves).
    expect((await (await import('../src/lib/db')).getOutbox()).filter((x) => x.kind === 'infringement')).toEqual([]);
  });

  it('interleaved numbers (A recovered while B was open) are sent statement by statement in chain order', async () => {
    const { closeDb } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();
    // Signed offline, nothing sent in between: A alloc → B alloc → A cancel → B issue.
    const a = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sA2' });
    const b = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sB' });
    await signer.closeNumber(a.number, null);
    const record = buildIssuedRecord({ number: b.number, handoff: handoff(), values: { offenceCode: '702', notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x' }, issuedAt: toLocalIso(t(8, 26)) });
    await signer.closeNumber(b.number, record);
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    const status = async (n: string) => (await (await fetch(`${base}/api/console/infringements/${n}`, { headers: staff })).json()).infringement.status;
    expect(await status(a.number)).toBe('cancelled');
    expect(await status(b.number)).toBe('issued');
    // Nothing of the chain is left queued (evidence jobs wait for scans this test never saves).
    expect((await (await import('../src/lib/db')).getOutbox()).filter((x) => x.kind === 'infringement')).toEqual([]);
  });

  it('an evidence job queued before its scan is saved waits for it, then uploads the photo', async () => {
    const { closeDb, enqueue, getOutbox, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    // The hit is reported (and its evidence queued) while the scan is still being saved.
    await enqueue('evidence', 'sEv');
    await backend.syncNow();
    expect((await getOutbox()).map((x) => x.key)).toContain('evidence:sEv');
    const bytes = new TextEncoder().encode('hot-list photo bytes');
    const sha = createHash('sha256').update(bytes).digest('hex');
    await saveScan(scan('sEv', t(9, 30), { outcome: 'hot_sighting', plate: 'ZQF907', key: 'ZQF907', image: new Blob([bytes], { type: 'image/jpeg' }), sha256: sha }));
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await getOutbox()).map((x) => x.key)).not.toContain('evidence:sEv');
    const photo = await fetch(`${base}/api/console/evidence/sEv`, { headers: staff });
    expect(photo.status).toBe(200);
    expect(Buffer.from(await photo.arrayBuffer()).toString()).toBe('hot-list photo bytes');
  });

  it('a signed issue the scan never recorded (app closed after signing) is applied to the scan and timing', async () => {
    const { closeDb, getObservation, getScan, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const o = newObservation({ id: 'oR', list, plate: 'QXS987', scanId: 'sR', at: t(8, 20, 5), instance: { restriction: list.restrictions[0]!, start: t(7), end: t(22) } });
    await saveScan(scan('sR', t(8, 20, 5), { observationId: 'oR' }), o);
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sR' });
    const record = buildIssuedRecord({ number: n.number, handoff: handoff(), values: { offenceCode: '702', notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x' }, issuedAt: toLocalIso(t(8, 26)) });
    await signer.closeNumber(n.number, record);
    // The app closed here: the issue is signed and queued, the scan and timing were never updated.
    expect((await getScan('sR'))?.infringement).toBeUndefined();
    expect(await backend.reconcileIssued()).toBe(1);
    expect((await getScan('sR'))?.infringement).toMatchObject({ number: n.number, status: 'issued', offenceCode: '702' });
    expect((await getObservation('oR'))?.status).toBe('issued');
    expect(await backend.reconcileIssued()).toBe(0);
  });

  it('evidence amendments sync from the handset in signing order; a photo added later uploads after its amendment', async () => {
    const { closeDb, getOutbox, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const { addEvidencePhoto } = await import('../src/lib/evidencePhotos');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '6001' }) as never);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    const o = newObservation({ id: 'oA', list, plate: 'QXS987', scanId: 'sA', at: t(8, 20, 5), instance: { restriction: list.restrictions[0]!, start: t(7), end: t(22) } });
    await saveScan(scan('sA', t(8, 20, 5), { observationId: 'oA' }), o);
    const n = await signer.allocateNumber({ officer: '6001', council: 'com', scanId: 'sA' });
    const record = buildIssuedRecord({ number: n.number, handoff: handoff(), values: { offenceCode: '702', notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x' }, issuedAt: toLocalIso(t(8, 26)) });
    await signer.closeNumber(n.number, record);
    await backend.reconcileIssued();
    // Signed offline, before the issue itself reached the backend.
    await signer.signAmendment(n.number, '6001', { kind: 'note', text: 'Checked the sign again: in force.' });
    const photo = await addEvidencePhoto(new File([new Uint8Array([1, 2, 3, 4])], 'p.jpg', { type: 'image/jpeg' }), 'signage', 'upload');
    await signer.signAmendment(n.number, '6001', { kind: 'photo_added', photo });
    await backend.syncNow();
    expect((await getOutbox()).filter((it) => it.kind === 'amendment' || it.kind === 'infringementPhoto')).toEqual([]);
    expect((await signer.getAmendments(n.number)).map((a) => a.sync)).toEqual([{ state: 'accepted' }, { state: 'accepted' }]);
    const detail = await (await fetch(`${base}/api/console/infringements/${n.number}`, { headers: staff })).json();
    expect(detail.notesAfterIssue).toEqual([expect.objectContaining({ text: 'Checked the sign again: in force.' })]);
    expect(detail.photos).toEqual([expect.objectContaining({ id: photo.id, addedAfterIssue: true, uploaded: true, removed: null })]);

    // Codex review, PR 79: an amendment signed for this backend is never sent to another one.
    await signer.signAmendment(n.number, '6001', { kind: 'note', text: 'Second note.' });
    const other = base.replace('127.0.0.1', 'localhost'); // the same server under another backend address
    backend.installBackend(() => ({ backendUrl: other, backendToken: DEVICE, officerNumber: '6001' }) as never);
    const dev2 = await backend.registerDevice();
    await fetch(`${base}/api/console/devices/${dev2.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();
    expect((await getOutbox()).filter((it) => it.kind === 'amendment')).toEqual([expect.objectContaining({ attempts: 0 })]);
    expect((await signer.getAmendments(n.number)).at(-1)?.sync).toBeUndefined();
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '6001' }) as never);
    await backend.syncNow();
    expect((await getOutbox()).filter((it) => it.kind === 'amendment')).toEqual([]);
    expect((await signer.getAmendments(n.number)).at(-1)?.sync).toEqual({ state: 'accepted' });
  });

  it('a statement refused outright stops only the signing chain: evidence still uploads and updates are still pulled', async () => {
    const { closeDb, enqueue, getKv, putKv, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    // A queued statement the server will refuse outright (its signature no longer verifies).
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sX' });
    const bundle = (await getKv<Record<string, any>>(`inBundle:${n.number}`))!;
    await putKv(`inBundle:${n.number}`, { ...bundle, allocation: { ...bundle.allocation, signature: 'AAAA' } });
    // An unrelated hot-list photo waiting to upload.
    const bytes = new TextEncoder().encode('unrelated hot-list photo');
    await saveScan(scan('sHot', t(9, 40), { outcome: 'hot_sighting', plate: 'ZQF907', key: 'ZQF907', image: new Blob([bytes], { type: 'image/jpeg' }), sha256: createHash('sha256').update(bytes).digest('hex') }));
    await enqueue('evidence', 'sHot');
    await backend.syncNow();
    expect(backend.backendState().lastError).toMatch(/Infringement sync stopped/);
    expect((await fetch(`${base}/api/console/evidence/sHot`, { headers: staff })).status).toBe(200);
    expect(await getKv(`backendCursor:${base}`)).toBeDefined(); // updates were pulled
  });

  it('a registration interrupted by a backend change is not recorded for the new backend', async () => {
    const { getKv } = await import('../src/lib/db');
    const backend = await import('../src/lib/backend');
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' };
    backend.installBackend(() => settings as never);
    const other = base.replace('127.0.0.1', 'localhost') + '/';
    const registering = backend.registerDevice();
    settings.backendUrl = other; // Settings change while the key is being loaded
    await expect(registering).rejects.toThrow(/backend changed/);
    expect(await getKv(`backendDevice:${other.replace(/\/+$/, '')}`)).toBeUndefined();
    settings.backendUrl = base;
  });

  it('recovery replaces an earlier cancelled attempt on the scan, but never an issued infringement', async () => {
    const { closeDb, getScan, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const inf = (number: string, status: 'cancelled' | 'issued') => ({ status, sync: 'pending' as const, pinSource: 'device' as const, handoffId: 'h0', number, offenceCode: '702' as const, offenceOverridden: false, timeFrom: 0, officerNumber: '5123' });
    const values = { offenceCode: '702' as const, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x' };
    // Scan C: the wizard was cancelled (number X), started again, and the second number's issue was signed.
    await saveScan({ ...scan('sC', t(8, 20, 5)), observationId: null, infringement: inf('05123000000000000001', 'cancelled') });
    const y = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sC' });
    await signer.closeNumber(y.number, buildIssuedRecord({ number: y.number, handoff: handoff(), values, issuedAt: toLocalIso(t(8, 26)) }));
    // Scan D: already shows another issued infringement; a stray signed issue must not displace it.
    await saveScan({ ...scan('sD', t(8, 20, 5)), observationId: null, infringement: inf('05123000000000000002', 'issued') });
    const z = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sD' });
    await signer.closeNumber(z.number, buildIssuedRecord({ number: z.number, handoff: handoff(), values, issuedAt: toLocalIso(t(8, 27)) }));
    expect(await backend.reconcileIssued()).toBe(1);
    const c = await getScan('sC');
    expect(c?.infringement).toMatchObject({ number: y.number, status: 'issued' });
    expect(c?.infringementHistory).toEqual([expect.objectContaining({ number: '05123000000000000001', status: 'cancelled' })]);
    expect((await getScan('sD'))?.infringement).toMatchObject({ number: '05123000000000000002', status: 'issued' });
  });

  it('evidence queued for another backend stays queued; evidence for this backend uploads', async () => {
    const { closeDb, enqueue, getOutbox, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const { evidenceJob } = await import('../src/lib/signer');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    const photo = async (id: string) => {
      const bytes = new TextEncoder().encode(`photo ${id}`);
      await saveScan(scan(id, t(9, 45), { outcome: 'hot_sighting', plate: 'ZQF907', key: 'ZQF907', image: new Blob([bytes], { type: 'image/jpeg' }), sha256: createHash('sha256').update(bytes).digest('hex') }));
    };
    await photo('sOther');
    await photo('sHere');
    await enqueue('evidence', evidenceJob('https://other-backend.example', 'sOther')); // signed for backend A, Settings now on this one
    await backend.queueEvidence('sHere');
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await fetch(`${base}/api/console/evidence/sOther`, { headers: staff })).status).toBe(404);
    expect((await fetch(`${base}/api/console/evidence/sHere`, { headers: staff })).status).toBe(200);
    expect((await getOutbox()).map((x) => x.id)).toEqual(['https://other-backend.example|sOther']);
  });

  it("an infringement issued for one backend can be neither reissued nor voided while Settings point at another", async () => {
    const { closeDb, getOutbox, getScan, saveScan } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' };
    backend.installBackend(() => settings as never);
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sI' });
    const record = buildIssuedRecord({ number: n.number, handoff: handoff(), values: { offenceCode: '702', notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x', service: { method: 'post' } }, issuedAt: toLocalIso(t(8, 26)) });
    await signer.closeNumber(n.number, record);
    const issued = { ...scan('sI', t(8, 20, 5)), observationId: null, infringement: { status: 'issued' as const, sync: 'pending' as const, pinSource: 'device' as const, handoffId: 'h', number: n.number, offenceCode: '702' as const, offenceOverridden: false, timeFrom: 0, officerNumber: '5123' } };
    await saveScan(issued);
    settings.backendUrl = base.replace('127.0.0.1', 'localhost'); // now another backend
    await expect(backend.reissue(issued, 'officer_error')).rejects.toThrow(/another backend/);
    await expect(backend.requestVoid(issued, 'officer_error', '')).rejects.toThrow(/another backend/);
    // Nor served: it would print with this backend's council and queue for a backend without the issue (Codex review, PR 27).
    await expect(backend.serveInfringement(n.number)).rejects.toThrow(/another backend/);
    expect(await backend.getService(n.number)).toBeUndefined();
    expect((await getScan('sI'))?.infringement).toMatchObject({ number: n.number, status: 'issued' });
    expect((await getOutbox()).some((x) => x.kind === 'voidRequest' || x.kind === 'service')).toBe(false);
    settings.backendUrl = base; // back on the original backend: service and the void request are allowed
    expect((await backend.serveInfringement(n.number))?.method).toBe('post');
    expect((await getOutbox()).filter((x) => x.kind === 'service').map((x) => x.id)).toEqual([`${base}|${n.number}`]);
    expect((await backend.requestVoid(issued, 'officer_error', '')).infringement?.status).toBe('void_requested');
  });

  it('a reissue is saved before its service sheet opens, and a sync meanwhile is kept (Codex review, PR 27)', async () => {
    const { closeDb, getScan, saveScan } = await import('../src/lib/db');
    await settleSync();
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const values = { offenceCode: '702' as const, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x', service: { method: 'hand' as const } };
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sRe' });
    await signer.closeNumber(n.number, buildIssuedRecord({ number: n.number, handoff: handoff(), values, issuedAt: toLocalIso(t(8, 26)) }));
    const issued = { ...scan('sRe', t(8, 20, 5)), observationId: null, infringement: { status: 'issued' as const, sync: 'synced' as const, pinSource: 'device' as const, handoffId: 'h', number: n.number, offenceCode: '702' as const, offenceOverridden: false, timeFrom: 0, officerNumber: '5123' } };
    await saveScan(issued);
    backend.setInfringementWizard(async () => ({ action: 'issue', values }));
    let seenAtService: string | undefined;
    backend.setServiceFlow(async ({ record }) => {
      // The sheet is open: the replacement is already saved, and a sync reconciles it meanwhile.
      const now = (await getScan('sRe'))!;
      seenAtService = now.infringement?.number;
      if (now.infringement?.number === record.number) await saveScan({ ...now, infringement: { ...now.infringement, sync: 'synced' } });
      return { number: record.number, method: 'hand', servedAt: toLocalIso(t(8, 40)), prints: 1 };
    });
    const out = await backend.reissue(issued, 'officer_error');
    const replacement = out.infringement!;
    expect(replacement.number).not.toBe(n.number);
    expect(seenAtService).toBe(replacement.number);
    expect((await getScan('sRe'))?.infringement).toMatchObject({ number: replacement.number, status: 'issued', reissueOf: n.number, sync: 'synced' });
    expect((await getScan('sRe'))?.infringementHistory).toMatchObject([{ number: n.number, status: 'voided' }]);
    expect((await backend.getService(replacement.number))?.method).toBe('hand');
    await settleSync();
  });

  it('a reissue still warns that the notice is for another council once its kerb list is gone (PR 175 review)', async () => {
    const { closeDb, saveScan } = await import('../src/lib/db');
    await settleSync();
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const values = { offenceCode: '702' as const, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x', service: { method: 'hand' as const } };
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sFar' });
    const original = handoff();
    const far = { ...original, location: { ...(original as unknown as { location: object }).location, displayId: 'copp-777' } } as typeof original;
    await signer.closeNumber(n.number, buildIssuedRecord({ number: n.number, handoff: far, values, issuedAt: toLocalIso(t(8, 26)) }));
    // The kerb's list is not on the handset: only the notice still says whose kerb it was.
    const issued = { ...scan('sFar', t(8, 20, 5)), listId: 'gone', observationId: null, infringement: { status: 'issued' as const, sync: 'synced' as const, pinSource: 'device' as const, handoffId: 'h', number: n.number, offenceCode: '702' as const, offenceOverridden: false, timeFrom: 0, officerNumber: '5123' } };
    await saveScan(issued);
    let warned: unknown;
    backend.setInfringementWizard(async (a) => { warned = a.councilWarning; return { action: 'cancel' }; });
    await backend.reissue(issued, 'officer_error');
    expect(warned).toEqual({ issuing: 'com', inUse: 'copp' });
    await settleSync();
  });

  it("a replacement handset continues the officer's daily sequence from the backend (no restart at 001)", async () => {
    const { closeDb, getKv } = await import('../src/lib/db');
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    // Officer 5123 already used sequences 1–4 today on the first handset (previous tests).
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();
    const b = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sC' });
    expect((b.allocation.statement as { sequence: number }).sequence).toBe(5);
    // Chain head, bundle and outbox row were written together.
    expect(await getKv(`inBundle:${b.number}`)).toBeTruthy();
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await (await fetch(`${base}/api/console/infringements/${b.number}`, { headers: staff })).json()).infringement.status).toBe('allocated');
  });

  it('photos added at issue go up after the issue and must match the signed hash (owner 09/12/2026)', async () => {
    const { closeDb } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const photos = await import('../src/lib/evidencePhotos');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();

    const p = await photos.addEvidencePhoto(new Blob(['tyre valve at twelve'], { type: 'image/jpeg' }), 'tyre_valve', 'upload');
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sPhoto' });
    const values = { offenceCode: '702' as const, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x', photos: [p] };
    await signer.closeNumber(n.number, buildIssuedRecord({ number: n.number, handoff: handoff(), values, issuedAt: toLocalIso(t(8, 26)) }));
    // Signing the issue queued the photo's upload in the same transaction (Codex review, PR 27).
    expect((await (await import('../src/lib/db')).getOutbox()).filter((x) => x.kind === 'infringementPhoto').map((x) => x.id)).toEqual([`${base}|${n.number}|${p.id}`]);
    // A sync already under way (started before the queueing) is joined; the next one sends the photo.
    for (let k = 0; k < 5 && (await (await import('../src/lib/db')).getOutbox()).some((x) => x.kind === 'infringementPhoto' || x.kind === 'infringement'); k++) await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await (await import('../src/lib/db')).getOutbox()).filter((x) => x.kind === 'infringementPhoto')).toEqual([]);

    const detail = await (await fetch(`${base}/api/console/infringements/${n.number}`, { headers: staff })).json();
    expect(detail.photos).toMatchObject([{ id: p.id, role: 'tyre_valve', source: 'upload', sha256: p.sha256, uploaded: true }]);
    const got = await fetch(`${base}/api/console/infringements/${n.number}/photos/${p.id}`, { headers: staff });
    expect(got.headers.get('x-content-sha256')).toBe(p.sha256);
    expect(await got.text()).toBe('tyre valve at twelve');

    // Other bytes, or a photo the signed record does not list, are refused.
    const put = (id: string, bytes: Buffer) => handsetFetch(`${base}/api/infringements/${n.number}/photos/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': dev.keyId, 'Content-Type': 'image/jpeg', 'X-Content-SHA256': createHash('sha256').update(bytes).digest('hex') }, body: new Uint8Array(bytes) });
    expect((await (await put(p.id, Buffer.from('a different photo'))).json()).error).toBe('sha256');
    expect((await put('not-on-the-record', Buffer.from('x'))).status).toBe(404);
  });

  it('service: affixed with a photo of the notice, or posted from the console queue (owner 09/12/2026)', async () => {
    const { closeDb } = await import('../src/lib/db');
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const photos = await import('../src/lib/evidencePhotos');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' } as never;
    backend.installBackend(() => settings);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();
    const values = (method: 'affix' | 'post') => ({ offenceCode: '702' as const, notes: 'n', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'x', service: { method } });
    const issue = async (scanId: string, method: 'affix' | 'post', test = false) => {
      const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId });
      await signer.closeNumber(n.number, buildIssuedRecord({ number: n.number, handoff: handoff(), values: values(method), issuedAt: toLocalIso(t(8, 26)), ...(test ? { test: true } : {}) }));
      return n.number;
    };
    const detail = async (n: string) => (await (await fetch(`${base}/api/console/infringements/${n}`, { headers: staff })).json());
    // syncNow joins a sync already under way (one a debounced requestSync started before the change was
    // queued) and runs again afterwards without waiting: sync until nothing of service is left queued.
    const { getOutbox } = await import('../src/lib/db');
    const drain = async (kinds: readonly string[] = ['service', 'infringementPhoto']) => {
      for (let k = 0; k < 5; k++) {
        await backend.syncNow();
        if (!(await getOutbox()).some((it) => kinds.includes(it.kind))) return;
      }
      throw new Error(`${kinds.join(', ')} still queued`);
    };
    const serviceCall = (n: string, body: unknown) => handsetFetch(`${base}/api/infringements/${n}/service`, { method: 'POST', headers: { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': dev.keyId, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    // Affix: printed, then a photo of the notice on the windscreen.
    const affixed = await issue('sAffix', 'affix');
    await drain(['infringement']);
    expect((await (await serviceCall(affixed, { method: 'affix', servedAt: toLocalIso(t(8, 28)), prints: 1 })).json()).message).toMatch(/photo/);
    expect((await (await serviceCall(affixed, { method: 'hand', servedAt: toLocalIso(t(8, 28)), prints: 1 })).json()).error).toBe('service_method');
    const photo = await photos.addEvidencePhoto(new Blob(['notice under the wiper'], { type: 'image/jpeg' }), 'notice_affixed', 'camera');
    backend.setServiceFlow(async ({ record }) => ({ number: record.number, method: 'affix', servedAt: toLocalIso(t(8, 28)), prints: 1, printedAt: toLocalIso(t(8, 27)), affixPhoto: photo, location: { lat: -37.81, lng: 144.96, accuracyM: 5 } }));
    expect((await backend.serveInfringement(affixed))?.method).toBe('affix');
    await drain();
    expect(backend.backendState().lastError).toBeUndefined();
    const a = await detail(affixed);
    expect(a.service).toMatchObject({ method: 'affix', prints: 1, affixPhoto: { id: photo.id, sha256: photo.sha256, uploaded: true }, location: { lat: -37.81 } });
    expect(a.events.map((e: { action: string }) => e.action)).toContain('served');
    // Recorded once: a second service is a no-op.
    expect(await (await serviceCall(affixed, { method: 'post', servedAt: toLocalIso(t(9, 0)), prints: 0, changeReason: 'x' })).json()).toEqual({ status: 'recorded', duplicate: true });

    // Post: queued at once on the device, then posted from the console.
    const posted = await issue('sPost', 'post');
    await drain(['infringement']);
    expect((await backend.serveInfringement(posted))?.method).toBe('post');
    await drain();
    const queue = async () => (await (await fetch(`${base}/api/console/posting-queue`, { headers: staff })).json()).infringements.map((x: { number: string }) => x.number);
    expect(await queue()).toContain(posted);
    expect(await queue()).not.toContain(affixed);
    expect((await (await fetch(`${base}/api/console/infringements/${affixed}/posted`, { method: 'POST', headers: staff })).json()).error).toBe('state');
    expect((await (await fetch(`${base}/api/console/infringements/${posted}/posted`, { method: 'POST', headers: staff })).json()).status).toBe('posted');
    expect(await queue()).not.toContain(posted);
    expect((await detail(posted)).service).toMatchObject({ method: 'post', postedBy: expect.any(String) });

    // Review R07: a test notice that reaches a live server (a late upload after test mode ended) is not
    // put in its posting queue, nor posted from it.
    const testPost = await issue('sTestPost', 'post', true);
    await drain(['infringement']);
    await backend.serveInfringement(testPost);
    await drain();
    expect((await detail(testPost)).infringement.caseClass).toBe('test');
    expect(await queue()).not.toContain(testPost);
    expect((await (await fetch(`${base}/api/console/infringements/${testPost}/posted`, { method: 'POST', headers: staff })).json()).error).toBe('case_class');

    const stale = await issue('sStale', 'post');
    await drain(['infringement']);
    await backend.serveInfringement(stale);
    await drain(['service']);
    expect(await queue()).toContain(stale);
    await handsetFetch(`${base}/api/infringements/${stale}/void-request`, { method: 'POST', headers: { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': dev.keyId, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'officer_error' }) });
    await fetch(`${base}/api/console/infringements/${stale}/void-decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    expect((await fetch(`${base}/api/console/infringements/${stale}/posted`, { method: 'POST', headers: staff })).status).toBe(409);
    expect((await detail(stale)).service.postedAt).toBeFalsy();

    // A voided notice is not served: refused by the server and by the handset (Codex review, PR 27).
    const voided = await issue('sVoid', 'affix');
    await drain(['infringement']);
    const devHeaders = { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': dev.keyId, 'Content-Type': 'application/json' };
    expect((await (await handsetFetch(`${base}/api/infringements/${voided}/void-request`, { method: 'POST', headers: devHeaders, body: JSON.stringify({ reason: 'officer_error' }) })).json()).status).toBe('void_requested');
    expect((await (await fetch(`${base}/api/console/infringements/${voided}/void-decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) })).json()).status).toBe('voided');
    const refused = await (await serviceCall(voided, { method: 'post', servedAt: toLocalIso(t(9, 0)), prints: 0, changeReason: 'x' })).json();
    expect(refused).toMatchObject({ error: 'state', message: expect.stringMatching(/voided/) });
    const { saveScan } = await import('../src/lib/db');
    await saveScan({ ...scan('sVoid', t(8, 20, 5)), observationId: null, infringement: { status: 'voided', sync: 'synced', pinSource: 'device', handoffId: 'h0', number: voided, offenceCode: '702', offenceOverridden: false, timeFrom: 0, officerNumber: '5123' } });
    await expect(backend.serveInfringement(voided)).rejects.toThrow(/voided/);
    expect(backend.canServe({ status: 'issued', sync: 'rejected' })).toBe(false);
    expect(backend.canServe({ status: 'void_requested', sync: 'synced' })).toBe(true);
    // A service queued before the handset learns the notice was voided is refused once, then kept
    // as refused: it is not retried on every sync (found by smoke:backend, #52).
    const late = await issue('sLate', 'post');
    await drain(['infringement']);
    await handsetFetch(`${base}/api/infringements/${late}/void-request`, { method: 'POST', headers: devHeaders, body: JSON.stringify({ reason: 'officer_error' }) });
    await fetch(`${base}/api/console/infringements/${late}/void-decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    expect((await backend.serveInfringement(late))?.method).toBe('post');
    const lateJob = async () => (await getOutbox()).find((it) => it.kind === 'service' && it.id.endsWith(`|${late}`));
    for (let k = 0; k < 5 && (await lateJob())?.rejected !== true; k++) await backend.syncNow();
    await backend.syncNow();
    await backend.syncNow();
    expect(await lateJob()).toMatchObject({ rejected: true, attempts: 1, lastError: expect.stringMatching(/voided/) });
    // Moot, not an error to reconcile (review R10): listed as refused, the sync is not failed by it.
    expect(await lateJob()).toMatchObject({ superseded: true });
    expect(backend.backendState().refused?.find((r) => r.id.endsWith(`|${late}`))).toMatchObject({ superseded: true });
    expect(backend.backendState().lastError ?? '').not.toMatch(/refused by the server/);

    // The A4 evidence package, built from what the backend holds now.
    const pkg = await fetch(`${base}/api/console/infringements/${affixed}/package.pdf`, { headers: staff });
    expect(pkg.status).toBe(200);
    expect(pkg.headers.get('content-type')).toBe('application/pdf');
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(new Uint8Array(await pkg.arrayBuffer()));
    expect(doc.getTitle()).toContain('evidence package');
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(7);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(595);
    const unissued = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sNone' });
    await backend.syncNow();
    expect((await fetch(`${base}/api/console/infringements/${unissued.number}/package.pdf`, { headers: staff })).status).toBe(409);
    await signer.closeNumber(unissued.number, null);
    await backend.syncNow();
  });

  it('pointing the handset at another backend: fresh registration, signing key and chain there; the first backend\'s state is kept', async () => {
    const { getKv } = await import('../src/lib/db');
    const backend = await import('../src/lib/backend');
    const signer = await import('../src/lib/signer');
    const staff = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    const settings = { backendUrl: base, backendToken: DEVICE, officerNumber: '5123' };
    backend.installBackend(() => settings as never);
    backend.backendSettingsChanged();
    await backend.syncNow();
    const keyA = (await signer.deviceKey()).keyId;
    expect(await getKv<number>(`backendCursor:${base}`)).toBeGreaterThan(0);
    // The same server under another name stands in for a second backend that never saw key A's chain.
    const other = base.replace('127.0.0.1', 'localhost');
    settings.backendUrl = other;
    backend.backendSettingsChanged();
    expect(backend.backendState().device).toBeUndefined();
    expect(await getKv(`backendCursor:${other}`)).toBeUndefined();
    const keyB = (await signer.deviceKey()).keyId;
    expect(keyB).not.toBe(keyA);
    await backend.syncNow(); // registers key B there (pending until approved)
    await backend.syncNow(); // a sync already running when the URL changed coalesces into one more run
    expect(await getKv(`backendDevice:${other}`)).toMatchObject({ keyId: keyB, status: 'pending' });
    await fetch(`${other}/api/console/devices/${keyB}/decision`, { method: 'POST', headers: staff, body: JSON.stringify({ approve: true }) });
    await backend.syncNow();
    // Key B's chain starts afresh: its first number is accepted, not refused as a chain break.
    const n = await signer.allocateNumber({ officer: '5123', council: 'com', scanId: 'sD' });
    await backend.syncNow();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await (await fetch(`${other}/api/console/infringements/${n.number}`, { headers: staff })).json()).infringement).toMatchObject({ status: 'allocated' });
    // Back to the first backend: its key, chain and cursor were kept.
    settings.backendUrl = base;
    backend.backendSettingsChanged();
    expect((await signer.deviceKey()).keyId).toBe(keyA);
    expect(await getKv<number>(`backendCursor:${base}`)).toBeGreaterThan(0);
    await expect(signer.closeNumber(n.number, null)).rejects.toThrow(/another backend/);
  });

  it('cancels an open 702 wizard if a late lookup finds valid payment before signing', async () => {
    const { getScan, saveScan } = await import('../src/lib/db');
    const backend = await import('../src/lib/backend');
    const { host } = await import('../src/lib/host');
    const { getBundle } = await import('../src/lib/signer');
    const { retryUncheckedLookups } = await import('../src/lib/paymentRetry');
    const capturedAt = Date.now() - 60_000;
    const saveManualCheck = async (id: string) => {
      const timing = { ...newObservation({ id: `timing-${id}`, list, plate: 'QXS987', scanId: id, at: capturedAt,
        instance: { restriction: list.restrictions[0]!, start: capturedAt - 60_000, end: capturedAt + 24 * 3600_000 } }),
      payment: { status: 'not_found' as const } };
      const sighting = scan(id, capturedAt, { observationId: timing.id,
        payment: { status: 'not_found', source: 'easypark', sourceRef: '7514', method: 'manual', checkedAt: capturedAt, checkedBy: '5123' },
        paymentLookup: { state: 'unchecked', reason: 'offline', at: capturedAt } });
      await saveScan(sighting, timing);
      return buildHandoff({ handoffId: crypto.randomUUID(), list, observation: timing, scan: sighting, offer: offenceFor(timing, capturedAt)!, officerNumber: '5123', device: 'test', vehicle: VEH, plateSecondEntry: { plate: sighting.plate, at: capturedAt } });
    };
    const retry = () => retryUncheckedLookups({ officer: () => '5123', online: () => true, sessions: async () => [
      { source: 'easypark', sourceRef: '7514', paidFrom: capturedAt - 60_000, paidTo: capturedAt + 60_000 },
    ] });
    const outcome = { action: 'issue' as const, values: { offenceCode: '702' as const, notes: 'Test', vehicle: { make: 'Holden', type: 'Hatchback', colour: 'White', registrationType: 'Standard' }, evidenceOverride: 'test' } };
    vi.stubGlobal('window', {});
    try {
      backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
      const start = host()!.startInfringement!;
      let allocated = '';
      backend.setInfringementWizard(async ({ number }) => {
        allocated = number;
        expect(await retry()).toBe(1);
        return outcome;
      });
      await expect(start(await saveManualCheck('conflicted-wizard'))).rejects.toThrow('Payment changed while the wizard was open');
      expect((await getBundle(allocated))?.closing?.statement).toMatchObject({ type: 'cancel' });
      expect(await getScan('conflicted-wizard')).toMatchObject({ paymentConflict: true });
      expect((await getScan('conflicted-wizard'))?.infringement).toBeUndefined();

      backend.setInfringementWizard(async () => outcome);
      const issued = await start(await saveManualCheck('unchanged-wizard'));
      expect(issued.status).toBe('issued');
      expect((await getBundle(issued.number!))?.closing?.statement).toMatchObject({ type: 'issue' });
      expect(await retry()).toBe(0);
      expect(await getScan('unchanged-wizard')).toMatchObject({ infringement: { status: 'issued' }, paymentLookup: { state: 'unchecked' } });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('WS5: the handset sends its lists and takes newer ones, published lists, tags and deletions from elsewhere', async () => {
    const { closeDb, getFlag, getList, getLists, getOutbox, putList, deleteList } = await import('../src/lib/db');
    await settleSync();
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const backend = await import('../src/lib/backend');
    // Wait for any sync already running (another test's), then one of our own.
    const sync = async () => { await backend.syncNow(); await backend.syncNow(); await settleSync(); };
    // A list made before the handset was connected goes up on the first sync.
    await putList({ ...list, id: 'ws5-kerb', name: 'Little Bourke 2P' });
    backend.installBackend(() => ({ backendUrl: base, backendToken: DEVICE, officerNumber: '5123' }) as never);
    const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
    const staffHeaders = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
    await fetch(`${base}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staffHeaders, body: JSON.stringify({ approve: true }) });
    await sync();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await db.query("select source, owner_officer, body->>'name' as name from lists where id = $1", ['ws5-kerb'])).rows[0]).toEqual({ source: 'officer', owner_officer: '5123', name: 'Little Bourke 2P' });
    expect(await getOutbox()).toEqual([]);

    // Another handset renames it later, the console publishes a hot list, and a tag is made elsewhere.
    const other = { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': await approvedKey(db), 'X-Officer-Number': '4471', 'Content-Type': 'application/json' };
    const renamed = { ...(await getList('ws5-kerb'))!, name: 'Little Bourke 2P (east)', updatedAt: Date.now() + 1000 };
    expect((await handsetFetch(`${base}/api/lists/ws5-kerb`, { method: 'PUT', headers: other, body: JSON.stringify({ list: renamed }) })).status).toBe(200);
    const hotList = { id: 'ws5-hot', type: 'hot', name: 'Wanted', notes: '', createdAt: Date.now(), updatedAt: Date.now(), entries: [] };
    expect((await fetch(`${base}/api/console/lists/publish`, { method: 'POST', headers: staffHeaders, body: JSON.stringify({ lists: [hotList] }) })).status).toBe(200);
    expect((await handsetFetch(`${base}/api/tags/WS5TAG`, { method: 'PUT', headers: other, body: JSON.stringify({ plate: 'WS5TAG', kind: 'disability', createdAt: Date.now() }) })).status).toBe(200);
    const changes = backend.backendState().remoteChanges ?? 0;
    await sync();
    expect(backend.backendState().lastError).toBeUndefined();
    expect((await getList('ws5-kerb'))?.name).toBe('Little Bourke 2P (east)');
    expect(await getList('ws5-hot')).toMatchObject({ name: 'Wanted', source: { origin: 'system' } });
    expect(await getFlag('WS5TAG')).toMatchObject({ kind: 'disability' });
    expect(backend.backendState().remoteChanges).toBeGreaterThan(changes);
    expect(await getOutbox()).toEqual([]);

    // A backup made before that tag is restored, holding a tag the console removes afterwards: the next
    // sync brings the downloaded tag back and applies the removal.
    const { replaceAll } = await import('../src/lib/db');
    expect((await handsetFetch(`${base}/api/tags/WS5OLD`, { method: 'PUT', headers: other, body: JSON.stringify({ plate: 'WS5OLD', kind: 'emergency', createdAt: Date.now() - 60_000 }) })).status).toBe(200);
    await sync();
    const oldTag = (await getFlag('WS5OLD'))!;
    expect((await fetch(`${base}/api/console/tags/WS5OLD/remove`, { method: 'POST', headers: staffHeaders, body: JSON.stringify({ reason: 'tagged_in_error' }) })).status).toBe(200);
    await sync();
    expect(await getFlag('WS5OLD')).toBeUndefined();
    await replaceAll({ lists: [], observations: [], scans: [], flags: [oldTag], merge: true });
    await replaceAll({ lists: [], observations: [], scans: [], flags: [oldTag], merge: false });
    expect(await getFlag('WS5TAG')).toBeUndefined();
    await sync();
    expect(backend.backendState().lastError).toBeUndefined();
    expect(await getFlag('WS5TAG')).toMatchObject({ kind: 'disability' });
    expect(await getFlag('WS5OLD')).toBeUndefined();

    // Deleted on the other handset: gone here after the next sync.
    expect((await handsetFetch(`${base}/api/lists/ws5-hot`, { method: 'PUT', headers: other, body: JSON.stringify({ deleted: { at: Date.now() + 5000 } }) })).status).toBe(200);
    await sync();
    expect(await getList('ws5-hot')).toBeUndefined();

    // Deleted here: the deletion goes up for other handsets.
    await deleteList('ws5-kerb');
    await sync();
    expect((await db.query('select deleted_at is not null as deleted from lists where id = $1', ['ws5-kerb'])).rows[0]).toEqual({ deleted: true });
    expect((await getLists()).map((l) => l.id)).not.toContain('ws5-kerb');
    expect(await getOutbox()).toEqual([]);
  });

  it('WS5 enforcementmaps: an officer who signs in on a handset another officer used receives all of their own lists', async () => {
    const { closeDb, getList } = await import('../src/lib/db');
    await settleSync();
    await closeDb();
    await new Promise<void>((res) => { const r = indexedDB.deleteDatabase('platewatch'); r.onsuccess = () => res(); r.onerror = () => res(); });
    const handler = createApp(db, { council: 'com', deviceToken: DEVICE, consoleToken: CONSOLE, corsOrigins: ['*'], version: 'test', safety: SAFETY, listMode: 'enforcementmaps' });
    const enforce = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => enforce.listen(0, r));
    const url = `http://127.0.0.1:${(enforce.address() as AddressInfo).port}`;
    try {
      // Officer 4471's own list, made on another handset, then a newer system list.
      const elsewhere = { Authorization: `Bearer ${DEVICE}`, 'X-Device-Key': await approvedKey(db), 'X-Officer-Number': '4471', 'Content-Type': 'application/json' };
      const mine = { id: 'ws5-own-4471', type: 'hot', name: 'Officer 4471 watch', notes: '', createdAt: Date.now(), updatedAt: Date.now(), entries: [], source: { origin: 'officer', serviceDay: '2026-12-07' } };
      expect((await handsetFetch(`${url}/api/lists/${mine.id}`, { method: 'PUT', headers: elsewhere, body: JSON.stringify({ list: mine }) })).status).toBe(200);
      const staffHeaders = { Authorization: `Bearer ${CONSOLE}`, 'X-Staff-Id': 'S1', 'Content-Type': 'application/json' };
      const sys = { id: 'ws5-sys-later', type: 'hot', name: 'Published later', notes: '', createdAt: Date.now(), updatedAt: Date.now(), entries: [] };
      expect((await fetch(`${url}/api/console/lists/publish`, { method: 'POST', headers: staffHeaders, body: JSON.stringify({ lists: [sys] }) })).status).toBe(200);

      const settings = { backendUrl: url, backendToken: DEVICE, officerNumber: '5123' };
      const backend = await import('../src/lib/backend');
      backend.installBackend(() => settings as never);
      const dev = await backend.registerDevice();
    remember(await (await import('../src/lib/signer')).deviceKey());
      await fetch(`${url}/api/console/devices/${dev.keyId}/decision`, { method: 'POST', headers: staffHeaders, body: JSON.stringify({ approve: true }) });
      const sync = async () => { await backend.syncNow(); await backend.syncNow(); await settleSync(); };
      await sync();
      expect(backend.backendState().lastError).toBeUndefined();
      expect(await getList('ws5-sys-later')).toBeDefined();
      expect(await getList(mine.id)).toBeUndefined();
      // The backend's mode now governs the handset: published lists are read-only here.
      const { listPermissions, policyContext } = await import('../src/lib/listPolicy');
      expect(policyContext().mode).toBe('enforcementmaps');
      expect(listPermissions((await getList('ws5-sys-later'))!, policyContext())).toMatchObject({ edit: false, delete: false, locked: 'system' });

      // Officer 4471 signs in on this handset: their list, older than 5123's cursor, still arrives.
      settings.officerNumber = '4471';
      await sync();
      expect(backend.backendState().lastError).toBeUndefined();
      expect(await getList(mine.id)).toMatchObject({ name: 'Officer 4471 watch' });

      // A backup restored here holds an older version of the published list (system lists do not
      // go up in this mode) and lacks the officer's own list: the next sync brings both back.
      const { replaceAll } = await import('../src/lib/db');
      await replaceAll({ lists: [{ ...(await getList('ws5-sys-later'))!, name: 'Old version from a backup', updatedAt: 1 }], observations: [], scans: [], merge: false });
      expect(await getList(mine.id)).toBeUndefined();
      await sync();
      expect(backend.backendState().lastError).toBeUndefined();
      expect(await getList('ws5-sys-later')).toMatchObject({ name: 'Published later' });
      expect(await getList(mine.id)).toMatchObject({ name: 'Officer 4471 watch' });
    } finally {
      (await import('../src/lib/listPolicy')).setBackendListMode(undefined);
      await new Promise<void>((r) => enforce.close(() => r()));
    }
  });
});

/** Wait until no handset sync is running (a sync can queue one more run after it finishes). */
async function settleSync(): Promise<void> {
  const { backendState } = await import('../src/lib/backend');
  for (let i = 0; i < 500 && backendState().syncing; i++) await new Promise((r) => setTimeout(r, 10));
}

function handoff(): InfringementHandoff {
  const list2 = list;
  const f = scan('sB', t(8, 20, 5), { payment: { status: 'not_found', source: 'easypark', sourceRef: '7514', checkedAt: t(8, 21), checkedBy: '5123' } });
  const o: Observation = { ...newObservation({ id: 'oB', list: list2, plate: 'QXS987', scanId: 'sB', at: t(8, 20, 5), instance: { restriction: list2.restrictions[0]!, start: t(7), end: t(22) } }), payment: { status: 'not_found' } };
  return buildHandoff({ handoffId: crypto.randomUUID(), list: list2, observation: o, scan: f, offer: offenceFor(o, t(8, 20, 5))!, officerNumber: '5123', device: 'test', vehicle: VEH, plateSecondEntry: { plate: 'QXS987', at: t(8, 22) } });
}
