/**
 * PlateWatch backend entry point. Configuration by environment (docs/BACKEND.md):
 *   DATABASE_URL                 postgres://… (or PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE)
 *   PLATEWATCH_DB_CA_FILE        CA bundle to verify the database's TLS certificate (Amazon RDS)
 *   PLATEWATCH_AUTH_MODE         development or oidc
 *   PLATEWATCH_DEVICE_TOKEN      development bearer token (≥ 24 chars)
 *   PLATEWATCH_CONSOLE_TOKEN     development console bearer token (≥ 24 chars)
 *   PLATEWATCH_COUNCIL           council code the I-N statements must name (default "com")
 *   PLATEWATCH_CORS_ORIGINS      comma-separated origins, or * (default *; tokens are bearer, no cookies)
 *   PLATEWATCH_APP_DIR           built PlateWatch app to serve at / (default ./dist when present)
 *   PLATEWATCH_TIMEZONE          council time zone for shift days (default Australia/Melbourne)
 *   PLATEWATCH_DEFAULT_BRANCH    branch for officers not in the roster (default parking)
 *   PLATEWATCH_HOT_ACK_SECONDS   seconds to acknowledge a hot-list pop-up before the soft Code 1 (default 60)
 *   PLATEWATCH_WATCHDOG_GRACE_SECONDS  extra wait before the server raises it itself (default 20)
 *   PLATEWATCH_RADIO_ESCALATE_SECONDS  auto-escalate to Code 1 with no radio response (default 0 = manual)
 *   PLATEWATCH_LIST_MODE         development (lists sync both ways) or enforcementmaps (WS5)
 *   PLATEWATCH_PAYMENT_PROVIDER  off, test (console-entered sessions) or live (PLATEWATCH_PAYMENT_PROVIDERS gateways)
 *   PLATEWATCH_TEST_ISSUES       on: a test server; handsets issue and print notices marked TEST (default off)
 *   PLATEWATCH_CONTROL_SCHEMA    control schema (default platewatch_control; WS4 S1a)
 *   PLATEWATCH_HANDSET_SIGN_IN   on: handsets ask officers to sign in (D51), once every officer has an account (default off).
 *                                Also lists from the console only: handset lists stay on the handset (decision 3c)
 *   PLATEWATCH_PAYID_DOMAIN      pay portal: each council's default PayID is <council>@<this domain>
 *   PLATEWATCH_TRUST_PROXY       on: behind a load balancer (the pay portal reads X-Forwarded-For); default off
 *   PLATEWATCH_DURESS_SETUP_SHA256  SHA-256 of the Duress Alarm server's set-up key; without it no link can be made over the network
 *   PORT                         default 8787
 *
 * `node server.mjs move-data --dry-run|--apply|--rollback` moves the data into its context's schema
 * (WS4 D26; server/moveCli.ts) instead of starting the server; `create-context` adds a council
 * branch and its context, `list-contexts` lists them (server/contextCli.ts); `create-account` creates
 * a council's first compliance lead (WS4 D33; server/accountCli.ts); `duress-link` links a branch to
 * Duress Alarm (server/duressLink.ts).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { createApp } from './app';
import { listMode } from './lists';
import { classifyLegacyNotices, createPool, migrate, type Db } from './db';
import { createFront, titleCase } from './front';
import { moveDataCli } from './moveCli';
import { createAccountCli } from './accountCli';
import { createContextCli, listContextsCli } from './contextCli';
import { createIdentity, type Identity } from './identity';
import { prefixedPhotos } from './photoStorage';
import { CONTROL_SCHEMA, openContext, openControl, resolveTenancy } from './tenancy';
import { councilName } from '../src/lib/listIndex';
import { S3Client } from '@aws-sdk/client-s3';
import { developmentAuth, oidcAuth } from './auth';
import { localPhotos, s3Photos } from './photoStorage';
import { duressLink, duressLinkCli } from './duressLink';
import { combinedProvider, gatewayProvider, gatewaysFromEnv, testPaymentProvider } from './paymentProvider';
import { noteWatchdogPass, runWatchdog, type SafetyConfig, type WatchdogState } from './safety';
import { settleStripeEvent } from './publicNotices';
import { stripeClient, stripeFromEnv } from './stripe';

const here = dirname(fileURLToPath(import.meta.url));
const env = process.env;

if (process.argv[2] === 'move-data') process.exit(await moveDataCli(process.argv.slice(3), env));
if (process.argv[2] === 'create-account') process.exit(await createAccountCli(process.argv.slice(3), env));
if (process.argv[2] === 'create-context') process.exit(await createContextCli(process.argv.slice(3), env));
if (process.argv[2] === 'duress-link') process.exit(await duressLinkCli(process.argv.slice(3), env));
if (process.argv[2] === 'list-contexts') process.exit(await listContextsCli(env));

function required(name: string, minLength = 1): string {
  const v = env[name]?.trim() ?? '';
  if (v.length < minLength) {
    console.error(`[platewatch-server] ${name} is required${minLength > 1 ? ` (at least ${minLength} characters)` : ''}.`);
    process.exit(2);
  }
  return v;
}

// DATABASE_URL, or PGHOST + PGUSER + PGDATABASE (+ PGPASSWORD, PGPORT): AWS injects the RDS secret that way.
const databaseUrl = env.DATABASE_URL?.trim() || undefined;
if (!databaseUrl && !(env.PGHOST && env.PGUSER && env.PGDATABASE)) required('DATABASE_URL');
const dbCa = env.PLATEWATCH_DB_CA_FILE ? readFileSync(env.PLATEWATCH_DB_CA_FILE, 'utf8') : undefined;
const authMode = required('PLATEWATCH_AUTH_MODE');
if (authMode !== 'development' && authMode !== 'oidc') throw new Error('PLATEWATCH_AUTH_MODE must be development or oidc.');
if (authMode === 'oidc' && required('OIDC_DEVICE_AUDIENCE') === required('OIDC_CONSOLE_AUDIENCE')) {
  throw new Error('OIDC device and console audiences must differ.');
}
const auth = authMode === 'oidc'
  ? oidcAuth({
    issuer: required('OIDC_ISSUER'), jwksUrl: required('OIDC_JWKS_URL'),
    deviceAudience: required('OIDC_DEVICE_AUDIENCE'), consoleAudience: required('OIDC_CONSOLE_AUDIENCE'),
    officerClaim: env.OIDC_OFFICER_CLAIM ?? 'officer_number',
  })
  : (() => {
    const device = required('PLATEWATCH_DEVICE_TOKEN', 24);
    const console = required('PLATEWATCH_CONSOLE_TOKEN', 24);
    if (device === console) throw new Error('Development device and console tokens must differ.');
    return developmentAuth(device, console);
  })();
const photoDriver = env.PLATEWATCH_PHOTO_STORAGE ?? 'local';
if (!['local', 's3'].includes(photoDriver)) throw new Error('PLATEWATCH_PHOTO_STORAGE must be local or s3.');
const photos = photoDriver === 's3' ? s3Photos(new S3Client({
  region: required('S3_REGION'),
  endpoint: env.S3_ENDPOINT || undefined,
  forcePathStyle: env.S3_PATH_STYLE === 'true',
  credentials: env.S3_ACCESS_KEY_ID ? {
    accessKeyId: required('S3_ACCESS_KEY_ID'), secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
    sessionToken: env.S3_SESSION_TOKEN || undefined,
  } : undefined,
}), required('S3_BUCKET')) : localPhotos(resolve(env.PLATEWATCH_PHOTO_DIR ?? './platewatch-photos'));
/** In-app updates (owner 10/12/2026): releases CI publishes from v* tags. S3 in AWS; a folder otherwise. */
const releases = env.PLATEWATCH_RELEASES_BUCKET
  ? s3Photos(new S3Client({ region: env.S3_REGION || env.AWS_REGION || 'ap-southeast-2' }), env.PLATEWATCH_RELEASES_BUCKET)
  : env.PLATEWATCH_RELEASES_DIR ? localPhotos(resolve(env.PLATEWATCH_RELEASES_DIR)) : undefined;
const apkUpdatesEnv = env.PLATEWATCH_APK_UPDATES?.trim();
if (apkUpdatesEnv && apkUpdatesEnv !== 'in_app' && apkUpdatesEnv !== 'managed') throw new Error('PLATEWATCH_APK_UPDATES must be in_app or managed.');
const webUpdatesEnv = env.PLATEWATCH_WEB_UPDATES?.trim();
if (webUpdatesEnv && webUpdatesEnv !== 'on' && webUpdatesEnv !== 'off') throw new Error('PLATEWATCH_WEB_UPDATES must be on or off.');
const paymentMode = env.PLATEWATCH_PAYMENT_PROVIDER ?? 'off';
if (paymentMode !== 'off' && paymentMode !== 'test' && paymentMode !== 'live') throw new Error('PLATEWATCH_PAYMENT_PROVIDER must be off, test or live.');
if (paymentMode === 'test' && authMode !== 'development') throw new Error('The test payment provider requires development sign-in.');
// Live (owner 16/12/2026): EasyPark, PayStay and the council's own pay system, each through its gateway.
const liveGateways = paymentMode === 'live' ? gatewaysFromEnv(env.PLATEWATCH_PAYMENT_PROVIDERS, env) : [];
const testIssuesEnv = env.PLATEWATCH_TEST_ISSUES?.trim() || 'off';
if (testIssuesEnv !== 'on' && testIssuesEnv !== 'off') throw new Error('PLATEWATCH_TEST_ISSUES must be on or off.');
const testIssues = testIssuesEnv === 'on';
const duressSetup = env.PLATEWATCH_DURESS_SETUP_SHA256?.trim() || undefined;
if (duressSetup && !/^[0-9a-f]{64}$/.test(duressSetup)) throw new Error('PLATEWATCH_DURESS_SETUP_SHA256 must be 64 lower-case hex digits.');
const appDirCandidate = resolve(env.PLATEWATCH_APP_DIR ?? resolve(here, '../dist'));
const consoleDir = [resolve(here, 'console'), resolve(here, '../dist-console')].find((d) => existsSync(resolve(d, 'index.html')));
const payDir = [resolve(here, 'pay'), resolve(here, '../server/pay/public')].find((d) => existsSync(resolve(d, 'index.html')));
const payIdDomain = env.PLATEWATCH_PAYID_DOMAIN?.trim().toLowerCase() || undefined;
const trustProxyEnv = env.PLATEWATCH_TRUST_PROXY?.trim() || 'off';
if (trustProxyEnv !== 'on' && trustProxyEnv !== 'off') throw new Error('PLATEWATCH_TRUST_PROXY must be on or off.');
const tokensDir = [resolve(here, 'civicmaps'), resolve(here, '../src/styles/civicmaps')].find((d) => existsSync(d));

const intEnv = (name: string, fallback: number) => (Number.isFinite(Number(env[name])) && env[name] !== '' && env[name] !== undefined ? Number(env[name]) : fallback);
const councilCode = (env.PLATEWATCH_COUNCIL ?? 'com').trim();
const councilTimeZone = env.PLATEWATCH_TIMEZONE ?? 'Australia/Melbourne';
const safetyDefaults: SafetyConfig = {
  timeZone: councilTimeZone,
  defaultBranch: env.PLATEWATCH_DEFAULT_BRANCH ?? 'parking',
  hotAckSeconds: intEnv('PLATEWATCH_HOT_ACK_SECONDS', 60),
  watchdogGraceSeconds: intEnv('PLATEWATCH_WATCHDOG_GRACE_SECONDS', 20),
  radioEscalateSeconds: intEnv('PLATEWATCH_RADIO_ESCALATE_SECONDS', 0),
};

/** PLATEWATCH_OFFENCES: JSON array of { code, label } (OQ30-8); invalid or absent = built-in labels. */
function offencesEnv(raw: string | undefined): { code: string; label: string }[] | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const rows = JSON.parse(raw) as unknown;
    if (!Array.isArray(rows)) throw new Error('not an array');
    return rows.filter((r): r is { code: string; label: string } => !!r && typeof r.code === 'string' && typeof r.label === 'string');
  } catch (e) {
    console.error('[platewatch-server] PLATEWATCH_OFFENCES ignored:', (e as Error).message);
    return undefined;
  }
}

/**
 * WS4 S1a tenancy: the control schema lists the contexts; each gets its own pool (search_path fixed
 * to its schema), migrations, app and watchdog. Before the data move (D26) the database still holds
 * the data in public: it is served there, as before, until the move runs.
 */
const conn = { url: databaseUrl, ca: dbCa };
const controlSchema = env.PLATEWATCH_CONTROL_SCHEMA?.trim() || CONTROL_SCHEMA;
const control = await openControl(conn, controlSchema);
const tenancy = await resolveTenancy(control, {
  council: { code: councilCode, name: councilName(councilCode), timeZone: councilTimeZone },
  branch: { key: safetyDefaults.defaultBranch, name: safetyDefaults.defaultBranch.charAt(0).toUpperCase() + safetyDefaults.defaultBranch.slice(1) },
}, { controlSchema, newId: randomUUID });

interface Opened { id: string; legacy: boolean; label: string; db: Db; council: string; councilId: string; councilName: string; branchKey: string; branchName: string; safety: SafetyConfig }
const opened: Opened[] = [];
if (tenancy.mode === 'unmoved') {
  console.warn(`[platewatch-server] data still in schema ${tenancy.source}: serving it there until the data move (WS4 D26, move-data).`);
  const db = createPool(databaseUrl, { ca: dbCa });
  const applied = await migrate(db);
  if (applied.length) console.log(`[platewatch-server] migrations applied: ${applied.join(', ')}`);
  opened.push({ id: '', legacy: true, label: `${councilCode} (${tenancy.source})`, db, council: councilCode, councilId: '', councilName: councilName(councilCode), branchKey: safetyDefaults.defaultBranch, branchName: titleCase(safetyDefaults.defaultBranch), safety: safetyDefaults });
} else {
  for (const c of tenancy.contexts) {
    const { db, applied } = await openContext(conn, c.schema);
    const label = `${c.councilCode}/${c.branchKey}`;
    if (applied.length) console.log(`[platewatch-server] ${label} migrations applied: ${applied.join(', ')}`);
    opened.push({ id: c.id, legacy: c.legacy, label, db, council: c.councilCode, councilId: c.councilId, councilName: c.councilName, branchKey: c.branchKey, branchName: c.branchName, safety: { ...safetyDefaults, timeZone: c.timeZone } });
  }
}

// Review R07: notices from before case classes are classed once, at the first start after migration 025:
// operational when live; a test server leaves them for staff (audited).
for (const o of opened) {
  const n = await classifyLegacyNotices(o.db, testIssues);
  if (n) console.log(`[platewatch-server] ${o.label}: ${n} notice(s) from before case classes classed operational`);
}
/*
 * Public notice look-up (owner 16/12/2026): PLATEWATCH_PUBLIC_LOOKUP=on serves /notices/ and
 * /api/public/<council>/notices/…. Pay now needs Stripe Connect (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
 * PLATEWATCH_STRIPE_ACCOUNTS, PLATEWATCH_PUBLIC_URL; test keys only unless PLATEWATCH_STRIPE_LIVE=approved).
 * PLATEWATCH_PUBLIC_LINK_SECRET signs photo links (≥ 32 chars; random per start when unset).
 */
const publicLookupEnv = env.PLATEWATCH_PUBLIC_LOOKUP?.trim() || 'off';
if (publicLookupEnv !== 'on' && publicLookupEnv !== 'off') throw new Error('PLATEWATCH_PUBLIC_LOOKUP must be on or off.');
const publicLookup = publicLookupEnv === 'on';
const stripe = publicLookup ? stripeFromEnv(env) : undefined;
const linkSecretEnv = env.PLATEWATCH_PUBLIC_LINK_SECRET?.trim() ?? '';
if (linkSecretEnv && linkSecretEnv.length < 32) throw new Error('PLATEWATCH_PUBLIC_LINK_SECRET must be at least 32 characters.');
const publicLinkSecret = linkSecretEnv || randomBytes(32).toString('hex');
const publicDir = [resolve(here, 'public'), resolve(here, '../server/public')].find((d) => existsSync(d));

function handsetSignIn(): boolean {
  const v = env.PLATEWATCH_HANDSET_SIGN_IN?.trim() || 'off';
  if (v !== 'on' && v !== 'off') throw new Error('PLATEWATCH_HANDSET_SIGN_IN must be on or off.');
  return v === 'on';
}
// Accounts, sessions and grants (WS4 S1b) need the contexts: not before the data move.
const identity: Identity | undefined = tenancy.mode === 'contexts'
  ? createIdentity({ ctl: control, contexts: opened.map((o) => ({ id: o.id, db: o.db, councilId: o.councilId, branchKey: o.branchKey, legacy: o.legacy })), handsetSignIn: handsetSignIn() })
  : undefined;

const corsOrigins = (env.PLATEWATCH_CORS_ORIGINS ?? '*').split(',').map((s) => s.trim()).filter(Boolean);
const watchdogState = new Map<string, WatchdogState>(opened.map((o) => [o.id, { lastPassAt: null, lastErrorAt: null, lastError: null }]));

const front = createFront(opened.map((o) => ({
  id: o.id,
  legacy: o.legacy,
  db: o.db,
  councilId: o.councilId,
  councilCode: o.council,
  branchKey: o.branchKey,
  councilName: o.councilName,
  branchName: o.branchName,
  duressLink: duressLink(o.db, o.safety, duressSetup),
  handler: createApp(o.db, {
    watchdog: () => watchdogState.get(o.id)!,
    locationAccess: identity?.locationAccess,
    councilAudit: identity ? (limit) => identity.councilAudit(o.councilId, limit) : undefined,
    accountAudit: identity ? (accountId, limit) => identity.accountAudit(o.councilId, accountId, limit) : undefined,
    governance: identity ? {
      branches: identity.governanceBranches, db: control,
      photos: (contextId: string) => { const x = opened.find((y) => y.id === contextId); return x ? (x.legacy ? photos : prefixedPhotos(photos, `${x.id}/`)) : undefined; },
    } : undefined,
    onDutySignOff: identity ? async ({ accountId, tokenHash }) => void (await identity.endSessions(tokenHash ? { tokenHash } : { accountId }, 'duty_sign_off')) : undefined,
    safety: o.safety,
    council: o.council,
    auth,
    // The legacy context keeps today's photo keys; any other context's photos sit under its own prefix.
    photos: o.legacy ? photos : prefixedPhotos(photos, `${o.id}/`),
    publicNotices: publicLookup ? { linkSecret: publicLinkSecret, ...(stripe ? { stripe: { client: stripeClient(stripe), config: stripe } } : {}) } : undefined,
    publicDir,
    payments: paymentMode === 'test' ? testPaymentProvider(o.db) : paymentMode === 'live' ? combinedProvider(liveGateways.map((g) => gatewayProvider(g))) : undefined,
    corsOrigins,
    appDir: existsSync(resolve(appDirCandidate, 'index.html')) ? appDirCandidate : undefined,
    consoleDir,
    tokensDir,
    version: pkg.version,
    offences: offencesEnv(env.PLATEWATCH_OFFENCES),
    sharedHistory: env.PLATEWATCH_SHARED_HISTORY === 'on',
    testIssues,
    // The pay-your-fine portal: every branch at its own link; each route stays off until switched on.
    pay: { timeZone: o.safety.timeZone, branchKey: o.branchKey, branchName: o.branchName, councilName: o.councilName, payIdDomain, testProvider: paymentMode === 'test', trustProxy: trustProxyEnv === 'on' },
    payDir,
    listMode: listMode(env.PLATEWATCH_LIST_MODE),
    listsLocal: !!identity && handsetSignIn(),
    // Every other context's hot lists, without its private fields (owner 26/12/2026).
    sharedHotLists: () => opened.filter((x) => x.id !== o.id).map((x) => ({
      contextId: x.id, council: x.council, db: x.db, mode: !!identity && handsetSignIn() ? 'enforcementmaps' as const : listMode(env.PLATEWATCH_LIST_MODE),
    })),
    releases,
    updateDefaults: {
      ...(apkUpdatesEnv ? { apkUpdates: apkUpdatesEnv as 'in_app' | 'managed' } : {}),
      ...(webUpdatesEnv ? { webUpdates: webUpdatesEnv === 'on' } : {}),
    },
  }),
})), identity, {
  corsOrigins,
  ...(stripe ? { stripeWebhook: (raw: Buffer, sig: string | undefined) => settleStripeEvent(raw, sig, stripe, opened.map((o) => ({ council: o.council, db: o.db })), Date.now()) } : {}),
});

// Raise the soft Code 1 for hits the handset could not report (and auto-escalate if configured), per context.
// Review R2/R3: one pass at a time per context (the database lock also covers other tasks); the last
// pass and the last error are kept for /api/health.
for (const o of opened) {
  let running = false;
  const state = watchdogState.get(o.id)!;
  setInterval(() => {
    if (running) return;
    running = true;
    void runWatchdog(o.db, o.safety, Date.now())
      .then((r) => {
        noteWatchdogPass(state, r);
        if (r.softCode1.length || r.escalated.length) console.log('[watchdog]', o.label, r);
        if (r.errors.length) console.error('[watchdog] error', o.label, r.errors);
      })
      .catch((e) => { state.lastErrorAt = Date.now(); state.lastError = String((e as Error)?.message ?? e).slice(0, 300); console.error('[watchdog] error', o.label, e); })
      .finally(() => { running = false; });
  }, 5000);
  // Review R3: "[watchdog] stale" once a minute while no pass has completed for a minute (the AWS alarm
  // watches for it and for "[watchdog] error"). A stuck pass keeps the lock, so every task says so.
  const startedAt = Date.now();
  setInterval(() => {
    const since = state.lastPassAt ?? startedAt;
    if (Date.now() - since > 60_000) console.error('[watchdog] stale', o.label, `no pass completed since ${new Date(since).toISOString()}`);
  }, 60_000);
}

const port = Number(env.PORT ?? 8787);
const server = createServer((req, res) => void front(req, res));
server.listen(port, () => console.log(`[platewatch-server] listening on :${port} (console /console/, contexts ${opened.map((o) => o.label).join(', ')})`));

const stop = () => server.close(() => void (identity?.close() ?? Promise.resolve()).then(() => Promise.all([control.end(), ...opened.map((o) => o.db.end())])).then(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
