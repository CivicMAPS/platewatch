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
 *   PORT                         default 8787
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { createApp } from './app';
import { listMode } from './lists';
import { createPool, migrate } from './db';
import { S3Client } from '@aws-sdk/client-s3';
import { developmentAuth, oidcAuth } from './auth';
import { localPhotos, s3Photos } from './photoStorage';
import { testPaymentProvider } from './paymentProvider';
import { runWatchdog, type SafetyConfig } from './safety';

const here = dirname(fileURLToPath(import.meta.url));
const env = process.env;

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
if (paymentMode !== 'off' && paymentMode !== 'test') throw new Error('PLATEWATCH_PAYMENT_PROVIDER must be off or test.');
if (paymentMode === 'test' && authMode !== 'development') throw new Error('The test payment provider requires development sign-in.');
const appDirCandidate = resolve(env.PLATEWATCH_APP_DIR ?? resolve(here, '../dist'));
const consoleDir = [resolve(here, 'console'), resolve(here, '../server/console')].find((d) => existsSync(d))!;
const tokensDir = [resolve(here, 'civicmaps'), resolve(here, '../src/styles/civicmaps')].find((d) => existsSync(d));

const db = createPool(databaseUrl, { ca: dbCa });
const applied = await migrate(db);
if (applied.length) console.log(`[platewatch-server] migrations applied: ${applied.join(', ')}`);

const intEnv = (name: string, fallback: number) => (Number.isFinite(Number(env[name])) && env[name] !== '' && env[name] !== undefined ? Number(env[name]) : fallback);
const safety: SafetyConfig = {
  timeZone: env.PLATEWATCH_TIMEZONE ?? 'Australia/Melbourne',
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

const handler = createApp(db, {
  safety,
  council: (env.PLATEWATCH_COUNCIL ?? 'com').trim(),
  auth,
  photos,
  payments: paymentMode === 'test' ? testPaymentProvider(db) : undefined,
  corsOrigins: (env.PLATEWATCH_CORS_ORIGINS ?? '*').split(',').map((s) => s.trim()).filter(Boolean),
  appDir: existsSync(resolve(appDirCandidate, 'index.html')) ? appDirCandidate : undefined,
  consoleDir,
  tokensDir,
  version: pkg.version,
  offences: offencesEnv(env.PLATEWATCH_OFFENCES),
  sharedHistory: env.PLATEWATCH_SHARED_HISTORY === 'on',
  listMode: listMode(env.PLATEWATCH_LIST_MODE),
  releases,
  updateDefaults: {
    ...(apkUpdatesEnv ? { apkUpdates: apkUpdatesEnv as 'in_app' | 'managed' } : {}),
    ...(webUpdatesEnv ? { webUpdates: webUpdatesEnv === 'on' } : {}),
  },
});

// Raise the soft Code 1 for hits the handset could not report (and auto-escalate if configured).
setInterval(() => void runWatchdog(db, safety, Date.now()).then((r) => (r.softCode1.length || r.escalated.length) && console.log('[watchdog]', r)).catch((e) => console.error('[watchdog]', e)), 5000);

const port = Number(env.PORT ?? 8787);
const server = createServer((req, res) => void handler(req, res));
server.listen(port, () => console.log(`[platewatch-server] listening on :${port} (console /console/, council ${env.PLATEWATCH_COUNCIL ?? 'com'})`));

const stop = () => server.close(() => void db.end().then(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
