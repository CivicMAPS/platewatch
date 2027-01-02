import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { readFileSync } from 'node:fs';
import { mapsKeyFor } from '../lib/mapsKey.ts';
import { AppStack, DnsStack } from '../lib/stacks.ts';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const STAND_IN_KEY = `AIza${'x'.repeat(35)}`;
const app = new cdk.App();
const env = { region: 'ap-southeast-2' };
const dns = new DnsStack(app, 'Dns', { env, zoneName: 'platewatch.civicmaps.com.au' });
const stack = new AppStack(app, 'App', { env, zone: dns.zone, domainName: 'platewatch.civicmaps.com.au', repoRoot, council: 'com', timeZone: 'Australia/Melbourne', hotAckSeconds: 60, radioEscalateSeconds: 0, listMode: 'development', sharedHistory: false, testIssues: true, releaseRepo: 'CivicMAPS/platewatch', releaseRepoIds: 'CivicMAPS@272728341/platewatch@1464882755', githubOidcExists: false, googleMapsKey: STAND_IN_KEY });
const t = Template.fromStack(stack);

test('the console image is built with the Google Maps key, and the handset web app without it', () => {
  const assets = JSON.parse(readFileSync(resolve(app.synth().directory, 'App.assets.json'), 'utf8')) as { dockerImages: Record<string, { source: { dockerBuildArgs?: Record<string, string> } }> };
  assert.deepEqual(Object.values(assets.dockerImages).map((i) => i.source.dockerBuildArgs), [{ VITE_GOOGLE_MAPS_API_KEY: STAND_IN_KEY }]);
  assert.ok(!JSON.stringify(t.toJSON()).includes(STAND_IN_KEY), 'the key is a build argument, not in the template');
  const dockerfile = readFileSync(resolve(repoRoot, 'server/Dockerfile'), 'utf8');
  assert.match(dockerfile, /VITE_GOOGLE_MAPS_API_KEY= VITE_GOOGLE_MAPS_MAP_ID= npm run build /);
});

test('a deploy without the Google Maps key stops, unless the map is turned off', () => {
  assert.equal(mapsKeyFor('on', ` ${STAND_IN_KEY}\n`), STAND_IN_KEY);
  assert.throws(() => mapsKeyFor('on', undefined), /PLATEWATCH_GOOGLE_MAPS_KEY/);
  assert.throws(() => mapsKeyFor('on', 'not-a-key'), (e: Error) => /PLATEWATCH_GOOGLE_MAPS_KEY/.test(e.message) && !e.message.includes('not-a-key'));
  assert.equal(mapsKeyFor('off', STAND_IN_KEY), undefined);
  assert.throws(() => mapsKeyFor('yes', STAND_IN_KEY), /on or off/);
});

test('database: private, encrypted, backed up, protected', () => {
  t.hasResourceProperties('AWS::RDS::DBInstance', { Engine: 'postgres', PubliclyAccessible: false, StorageEncrypted: true, BackupRetentionPeriod: 7, DeletionProtection: true, DBInstanceClass: 'db.t4g.micro' });
});

test('no NAT gateway; HTTPS listener with HTTP redirected', () => {
  t.resourceCountIs('AWS::EC2::NatGateway', 0);
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', { Protocol: 'HTTPS', Port: 443 });
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::Listener', { Protocol: 'HTTP', Port: 80, DefaultActions: [Match.objectLike({ Type: 'redirect' })] });
  t.hasResourceProperties('AWS::CertificateManager::Certificate', { DomainName: 'platewatch.civicmaps.com.au', ValidationMethod: 'DNS' });
});

test('server gets the database and tokens as secrets, never as plain environment', () => {
  const task = Object.values(t.findResources('AWS::ECS::TaskDefinition'))[0] as { Properties: { ContainerDefinitions: { Environment: { Name: string }[]; Secrets: { Name: string }[] }[] } };
  const c = task.Properties.ContainerDefinitions[0]!;
  assert.deepEqual(c.Secrets.map((s) => s.Name).sort(), ['PGDATABASE', 'PGHOST', 'PGPASSWORD', 'PGPORT', 'PGUSER', 'PLATEWATCH_CONSOLE_TOKEN', 'PLATEWATCH_DEVICE_TOKEN']);
  const plain = c.Environment.map((e) => e.Name);
  for (const s of ['PGPASSWORD', 'PLATEWATCH_DEVICE_TOKEN', 'PLATEWATCH_CONSOLE_TOKEN', 'DATABASE_URL']) assert.ok(!plain.includes(s), `${s} must not be plain`);
  assert.ok(plain.includes('PLATEWATCH_DB_CA_FILE'));
});

test('server environment matches server/main.ts: auth mode, list mode, S3 photos', () => {
  const task = Object.values(t.findResources('AWS::ECS::TaskDefinition'))[0] as { Properties: { ContainerDefinitions: { Environment: { Name: string; Value: unknown }[] }[] } };
  const env = Object.fromEntries(task.Properties.ContainerDefinitions[0]!.Environment.map((e) => [e.Name, e.Value]));
  assert.equal(env.PLATEWATCH_AUTH_MODE, 'development');
  assert.equal(env.PLATEWATCH_LIST_MODE, 'development');
  assert.equal(env.PLATEWATCH_SHARED_HISTORY, 'off');
  assert.equal(env.PLATEWATCH_TEST_ISSUES, 'on');
  assert.equal(env.PLATEWATCH_DURESS_SETUP_SHA256, undefined);
  assert.equal(env.PLATEWATCH_PHOTO_STORAGE, 's3');
  assert.ok(env.S3_BUCKET && env.S3_REGION);
  for (const k of Object.keys(env)) assert.ok(!k.startsWith('S3_ACCESS') && !k.startsWith('S3_SECRET'), `${k}: the task role supplies S3 credentials`);
});

test('photo bucket: private, encrypted, versioned, TLS only, kept; the server cannot delete', () => {
  t.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    VersioningConfiguration: { Status: 'Enabled' },
    BucketEncryption: Match.objectLike({ ServerSideEncryptionConfiguration: [Match.objectLike({ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } })] }),
  });
  t.hasResource('AWS::S3::Bucket', { DeletionPolicy: 'Retain' });
  t.hasResourceProperties('AWS::S3::BucketPolicy', { PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]) } });
  const actions = JSON.stringify(Object.values(t.findResources('AWS::IAM::Policy')).map((p) => (p as { Properties: unknown }).Properties));
  assert.ok(actions.includes('s3:PutObject') && actions.includes('s3:GetObject'));
  assert.ok(!actions.includes('s3:DeleteObject'), 'the server must not be able to delete evidence');
  t.hasResourceProperties('AWS::EC2::VPCEndpoint', { VpcEndpointType: 'Gateway' });
});

test('health check on /api/health; database reachable only from the service', () => {
  t.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', { HealthCheckPath: '/api/health' });
  t.hasResourceProperties('AWS::EC2::SecurityGroupIngress', { Description: 'PlateWatch server', SourceSecurityGroupId: Match.anyValue(), FromPort: { 'Fn::GetAtt': [Match.stringLikeRegexp('^Database'), 'Endpoint.Port'] } });
});

test('release CI role: GitHub OIDC on main and v* tags only, in both subject forms', () => {
  const roles = Object.values(t.findResources('AWS::IAM::Role')) as { Properties: { RoleName?: string; AssumeRolePolicyDocument: { Statement: { Condition?: Record<string, Record<string, unknown>> }[] } } }[];
  const role = roles.find((r) => r.Properties.RoleName === 'PlateWatchReleaseCi');
  assert.ok(role);
  const cond = role.Properties.AssumeRolePolicyDocument.Statement[0]!.Condition!;
  assert.deepEqual(cond.StringEquals, { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' });
  assert.deepEqual(cond.StringLike!['token.actions.githubusercontent.com:sub'], [
    'repo:CivicMAPS/platewatch:ref:refs/heads/main',
    'repo:CivicMAPS/platewatch:ref:refs/tags/v*',
    'repo:CivicMAPS@272728341/platewatch@1464882755:ref:refs/heads/main',
    'repo:CivicMAPS@272728341/platewatch@1464882755:ref:refs/tags/v*',
  ]);
});

test('one-off commands (create-context, create-account): a run-task line for the server container, plus cluster and service', () => {
  const outputs = t.findOutputs('*');
  for (const k of ['ClusterName', 'ServiceName', 'RunTaskCommand']) assert.ok(outputs[k], `${k} output`);
  const task = Object.values(t.findResources('AWS::ECS::TaskDefinition'))[0] as { Properties: { ContainerDefinitions: { Name: string }[] } };
  assert.equal(task.Properties.ContainerDefinitions[0]!.Name, 'web');
  const line = JSON.stringify(outputs.RunTaskCommand!.Value);
  for (const part of ['aws ecs run-task', '--launch-type FARGATE', 'assignPublicIp=ENABLED', '\\"name\\":\\"web\\"', 'dist-server/server.mjs']) assert.ok(line.includes(part), part);
});

test('review R3: no alarms or standby database unless asked for', () => {
  t.resourceCountIs('AWS::CloudWatch::Alarm', 0);
  t.resourceCountIs('AWS::SNS::Topic', 0);
  t.hasResourceProperties('AWS::RDS::DBInstance', { MultiAZ: false });
});

test('review R3: with an alarm address, server down, watchdog, database CPU and storage alarms email it', () => {
  const app2 = new cdk.App();
  const dns2 = new DnsStack(app2, 'Dns', { env, zoneName: 'platewatch.civicmaps.com.au' });
  const s2 = new AppStack(app2, 'App', { env, zone: dns2.zone, domainName: 'platewatch.civicmaps.com.au', repoRoot, council: 'com', timeZone: 'Australia/Melbourne', hotAckSeconds: 60, radioEscalateSeconds: 0, listMode: 'development', sharedHistory: false, testIssues: true, duressSetupSha256: 'a'.repeat(64), releaseRepo: 'CivicMAPS/platewatch', releaseRepoIds: '', githubOidcExists: false, alarmEmail: 'ops@example.org', dbMultiAz: true });
  const t2 = Template.fromStack(s2);
  t2.hasResourceProperties('AWS::ECS::TaskDefinition', { ContainerDefinitions: Match.arrayWith([Match.objectLike({ Environment: Match.arrayWith([{ Name: 'PLATEWATCH_DURESS_SETUP_SHA256', Value: 'a'.repeat(64) }]) })]) });
  t2.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'ops@example.org' });
  t2.resourceCountIs('AWS::CloudWatch::Alarm', 4);
  t2.hasResourceProperties('AWS::Logs::MetricFilter', { FilterPattern: '?"[watchdog] error" ?"[watchdog] stale"' });
  t2.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'HealthyHostCount', Threshold: 1, ComparisonOperator: 'LessThanThreshold', TreatMissingData: 'breaching' });
  t2.hasResourceProperties('AWS::RDS::DBInstance', { MultiAZ: true });
  for (const a of Object.values(t2.findResources('AWS::CloudWatch::Alarm')) as { Properties: { AlarmActions: unknown[]; OKActions: unknown[] } }[]) {
    assert.equal(a.Properties.AlarmActions.length, 1);
    assert.equal(a.Properties.OKActions.length, 1);
  }
});
