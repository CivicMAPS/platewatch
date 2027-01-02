import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import { mapsKeyFor } from '../lib/mapsKey.ts';
import { AppStack, DnsStack } from '../lib/stacks.ts';

const app = new cdk.App();
const ctx = (k: string) => app.node.tryGetContext(k);
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: (ctx('region') as string) ?? 'ap-southeast-2' };
const zoneName = ctx('zoneName') as string;
const listMode = String(ctx('listMode') ?? 'development');
if (listMode !== 'development' && listMode !== 'enforcementmaps') throw new Error('listMode must be development or enforcementmaps.');
const testIssues = String(ctx('testIssues') ?? 'off');
if (testIssues !== 'on' && testIssues !== 'off') throw new Error('testIssues must be on or off.');
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const dns = new DnsStack(app, 'PlateWatchDns', { env, zoneName, description: `PlateWatch: DNS zone for ${zoneName}` });
new AppStack(app, 'PlateWatchApp', {
  env,
  description: 'PlateWatch field-test backend: Fargate, RDS PostgreSQL, S3 photos, HTTPS load balancer',
  zone: dns.zone,
  domainName: zoneName,
  repoRoot,
  googleMapsKey: mapsKeyFor(String(ctx('googleMaps') ?? 'on'), process.env.PLATEWATCH_GOOGLE_MAPS_KEY),
  council: String(ctx('council') ?? 'com'),
  timeZone: String(ctx('timeZone') ?? 'Australia/Melbourne'),
  hotAckSeconds: Number(ctx('hotAckSeconds') ?? 60),
  radioEscalateSeconds: Number(ctx('radioEscalateSeconds') ?? 0),
  listMode,
  sharedHistory: String(ctx('sharedHistory') ?? 'off') === 'on',
  duressSetupSha256: String(ctx('duressSetupSha256') ?? '') || undefined,
  // Test notices, marked TEST - NOT A VALID NOTICE, until live issuance is approved (owner 15/12/2026).
  testIssues: testIssues === 'on',
  // Review R3: -c alarmEmail=ops@example.org for alarms by email; -c dbMultiAz=true for a standby database.
  alarmEmail: String(ctx('alarmEmail') ?? '') || undefined,
  dbMultiAz: String(ctx('dbMultiAz') ?? 'false') === 'true',
  releaseRepo: String(ctx('releaseRepo') ?? 'CivicMAPS/platewatch'),
  // GitHub's OIDC subject with immutable IDs; -c releaseRepoIds= (empty) to trust only the name form.
  releaseRepoIds: String(ctx('releaseRepoIds') ?? 'CivicMAPS@272728341/platewatch@1464882755'),
  // -c githubOidcExists=true when the account already has token.actions.githubusercontent.com.
  githubOidcExists: String(ctx('githubOidcExists') ?? 'false') === 'true',
});
cdk.Tags.of(app).add('Project', 'PlateWatch');
cdk.Tags.of(app).add('Environment', 'field-test');
