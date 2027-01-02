/**
 * PlateWatch backend on AWS for field testing (deploy/aws/README.md).
 *
 * PlateWatchDns  Route 53 public zone for the delegated subdomain (e.g. platewatch.civicmaps.com.au).
 *                Its four name servers are added once as NS records at the DNS host of the parent
 *                domain (Cloudflare or VentraIP); certificates and records are then automatic.
 * PlateWatchApp  VPC with public and isolated subnets (no NAT gateway); PostgreSQL 16 on RDS in the
 *                isolated subnets (encrypted, 7-day backups, deletion protection, TLS verified by the
 *                server); the server container on ECS Fargate behind an HTTPS load balancer (ACM
 *                certificate, HTTP → HTTPS); device and console tokens generated in Secrets Manager;
 *                evidence photos in a private S3 bucket (encrypted, versioned, kept if the stack goes).
 *                Lists and tags live in PostgreSQL and are shared by every handset (WS5).
 */
import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecsPatterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secrets from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';

export interface DnsStackProps extends cdk.StackProps {
  zoneName: string;
}

export class DnsStack extends cdk.Stack {
  readonly zone: route53.PublicHostedZone;

  constructor(scope: Construct, id: string, props: DnsStackProps) {
    super(scope, id, props);
    this.zone = new route53.PublicHostedZone(this, 'Zone', {
      zoneName: props.zoneName,
      comment: 'PlateWatch field-test backend. Delegated from the parent domain with NS records.',
    });
    new cdk.CfnOutput(this, 'NameServers', {
      value: cdk.Fn.join(' ', this.zone.hostedZoneNameServers!),
      description: `Add one NS record per name server for "${props.zoneName}" at the DNS host of the parent domain.`,
    });
  }
}

export interface AppStackProps extends cdk.StackProps {
  zone: route53.IHostedZone;
  domainName: string;
  /** Repository root (the Docker build context: server/Dockerfile). */
  repoRoot: string;
  /** Google Maps browser key built into the console (lib/mapsKey.ts); without it maps are plain plans. */
  googleMapsKey?: string;
  council: string;
  timeZone: string;
  hotAckSeconds: number;
  radioEscalateSeconds: number;
  /** PLATEWATCH_LIST_MODE: development (every list syncs both ways) or enforcementmaps (WS5). */
  listMode: 'development' | 'enforcementmaps';
  /** PLATEWATCH_SHARED_HISTORY: every officer's sightings of a plate (WS3 4.2); off by default. */
  sharedHistory: boolean;
  /** PLATEWATCH_DURESS_SETUP_SHA256: the SHA-256 of the Duress Alarm server's set-up key. Not a secret. */
  duressSetupSha256?: string;
  /** PLATEWATCH_TEST_ISSUES: a test server; handsets issue and print notices marked TEST (owner 15/12/2026). */
  testIssues: boolean;
  /**
   * Review R3: where operational alarms go by email (server down, watchdog failing or stalled, database
   * CPU or storage). Empty: no alarms (the default until the owner names an address).
   */
  alarmEmail?: string;
  /** Review R3: a standby database in a second zone (RDS Multi-AZ). Off by default: an owner decision (cost). */
  dbMultiAz?: boolean;
  /** GitHub repository allowed to publish signed releases (owner/name). */
  releaseRepo: string;
  /**
   * The same repository as GitHub now names it in OIDC subjects, with its immutable owner and
   * repository IDs (owner@id/name@id). Empty to trust only the plain owner/name form.
   */
  releaseRepoIds: string;
  /** The account already has GitHub's OIDC identity provider (an account holds only one per URL). */
  githubOidcExists: boolean;
}

export class AppStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);

    // No NAT gateway (cost): tasks sit in public subnets with a public IP and accept traffic only
    // from the load balancer; the database is in isolated subnets with no route to the internet.
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: 'database', subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    // S3 traffic stays on the AWS network (gateway endpoint: no charge).
    vpc.addGatewayEndpoint('S3', { service: ec2.GatewayVpcEndpointAwsService.S3, subnets: [{ subnetType: ec2.SubnetType.PUBLIC }] });

    // Evidence photos. The server only puts and reads objects; nothing it does can delete one.
    const photos = new s3.Bucket(this, 'Photos', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Android releases (docs/ANDROID-RELEASES.md): signed APKs and live web bundles, named by their
    // SHA-256, and latest.json. CI writes them; the server only reads and serves them.
    const releases = new s3.Bucket(this, 'Releases', {
      bucketName: `platewatch-releases-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // GitHub Actions signs and publishes releases with short-lived credentials (no stored AWS keys),
    // only from main and v* tags of this repository.
    const githubOidc = props.githubOidcExists
      ? iam.OidcProviderNative.fromOidcProviderArn(this, 'GitHubOidc', `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`)
      : new iam.OidcProviderNative(this, 'GitHubOidc', { url: 'https://token.actions.githubusercontent.com', clientIds: ['sts.amazonaws.com'] });
    const releaseCi = new iam.Role(this, 'ReleaseCi', {
      roleName: 'PlateWatchReleaseCi',
      description: 'GitHub Actions: read the Android release key, publish releases',
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(githubOidc.oidcProviderArn, {
        StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' },
        StringLike: {
          // GitHub's subject is repo:owner/name:ref:… or, with immutable IDs, repo:owner@id/name@id:ref:…
          // (seen in CloudTrail 11/12/2026). Trust both, on main and v* tags only.
          'token.actions.githubusercontent.com:sub': [props.releaseRepo, props.releaseRepoIds]
            .filter(Boolean)
            .flatMap((repo) => [`repo:${repo}:ref:refs/heads/main`, `repo:${repo}:ref:refs/tags/v*`]),
        },
      }),
    });
    // The key itself was created by the owner in Secrets Manager (10/12/2026), never in the repository.
    releaseCi.addToPolicy(new iam.PolicyStatement({
      actions: ['secretsmanager:GetSecretValue'],
      resources: [`arn:aws:secretsmanager:${this.region}:${this.account}:secret:platewatch/android-release-*`],
    }));
    releases.grantPut(releaseCi);
    releases.grantRead(releaseCi);

    const db = new rds.DatabaseInstance(this, 'Database', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      credentials: rds.Credentials.fromGeneratedSecret('platewatch'),
      databaseName: 'platewatch',
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageEncrypted: true,
      publiclyAccessible: false,
      multiAz: props.dbMultiAz ?? false,
      backupRetention: cdk.Duration.days(7),
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
      autoMinorVersionUpgrade: true,
      cloudwatchLogsExports: ['postgresql'],
      cloudwatchLogsRetention: logs.RetentionDays.ONE_MONTH,
    });

    const token = (name: string, description: string) =>
      new secrets.Secret(this, name, { description, generateSecretString: { passwordLength: 48, excludePunctuation: true } });
    const deviceToken = token('DeviceToken', 'PlateWatch device token (Settings → Backend on each handset).');
    const consoleToken = token('ConsoleToken', 'PlateWatch console token (CommandMAPS stand-in).');

    const certificate = new acm.Certificate(this, 'Certificate', {
      domainName: props.domainName,
      validation: acm.CertificateValidation.fromDns(props.zone),
    });

    const cluster = new ecs.Cluster(this, 'Cluster', { vpc });
    const dbSecret = db.secret!;

    const logDriver = new ecs.AwsLogDriver({ streamPrefix: 'platewatch', logRetention: logs.RetentionDays.ONE_MONTH });
    const service = new ecsPatterns.ApplicationLoadBalancedFargateService(this, 'Server', {
      cluster,
      cpu: 512,
      memoryLimitMiB: 1024,
      desiredCount: 1,
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      assignPublicIp: true,
      publicLoadBalancer: true,
      protocol: elbv2.ApplicationProtocol.HTTPS,
      sslPolicy: elbv2.SslPolicy.RECOMMENDED_TLS,
      certificate,
      domainName: props.domainName,
      domainZone: props.zone,
      redirectHTTP: true,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
      taskImageOptions: {
        image: ecs.ContainerImage.fromAsset(props.repoRoot, {
          file: 'server/Dockerfile', platform: Platform.LINUX_AMD64,
          ...(props.googleMapsKey ? { buildArgs: { VITE_GOOGLE_MAPS_API_KEY: props.googleMapsKey } } : {}),
        }),
        containerPort: 8787,
        environment: {
          PORT: '8787',
          NODE_ENV: 'production',
          PLATEWATCH_COUNCIL: props.council,
          PLATEWATCH_TIMEZONE: props.timeZone,
          PLATEWATCH_HOT_ACK_SECONDS: String(props.hotAckSeconds),
          PLATEWATCH_RADIO_ESCALATE_SECONDS: String(props.radioEscalateSeconds),
          PLATEWATCH_CORS_ORIGINS: '*',
          // Development sign-in: the device and console tokens below (OIDC once CivicMAPS sign-in exists).
          PLATEWATCH_AUTH_MODE: 'development',
          PLATEWATCH_LIST_MODE: props.listMode,
          PLATEWATCH_SHARED_HISTORY: props.sharedHistory ? 'on' : 'off',
          PLATEWATCH_TEST_ISSUES: props.testIssues ? 'on' : 'off',
          ...(props.duressSetupSha256 ? { PLATEWATCH_DURESS_SETUP_SHA256: props.duressSetupSha256 } : {}),
          // Behind the load balancer: the pay portal limits failed look-ups by the payer's address.
          PLATEWATCH_TRUST_PROXY: 'on',
          // Photos in S3 with the task role's credentials (no keys in the environment).
          PLATEWATCH_PHOTO_STORAGE: 's3',
          S3_REGION: this.region,
          S3_BUCKET: photos.bucketName,
          PLATEWATCH_RELEASES_BUCKET: releases.bucketName,
          // Verify the RDS certificate (CA bundle baked into the image).
          PLATEWATCH_DB_CA_FILE: '/app/rds-ca.pem',
        },
        secrets: {
          PGHOST: ecs.Secret.fromSecretsManager(dbSecret, 'host'),
          PGPORT: ecs.Secret.fromSecretsManager(dbSecret, 'port'),
          PGUSER: ecs.Secret.fromSecretsManager(dbSecret, 'username'),
          PGPASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password'),
          PGDATABASE: ecs.Secret.fromSecretsManager(dbSecret, 'dbname'),
          PLATEWATCH_DEVICE_TOKEN: ecs.Secret.fromSecretsManager(deviceToken),
          PLATEWATCH_CONSOLE_TOKEN: ecs.Secret.fromSecretsManager(consoleToken),
        },
        logDriver,
      },
    });
    service.targetGroup.configureHealthCheck({ path: '/api/health', healthyHttpCodes: '200', interval: cdk.Duration.seconds(30) });
    service.targetGroup.setAttribute('deregistration_delay.timeout_seconds', '15');
    db.connections.allowDefaultPortFrom(service.service, 'PlateWatch server');
    photos.grantPut(service.taskDefinition.taskRole);
    photos.grantRead(service.taskDefinition.taskRole);
    releases.grantRead(service.taskDefinition.taskRole);

    if (props.alarmEmail) this.alarms(props.alarmEmail, service, db, logDriver.logGroup!);

    const url = `https://${props.domainName}`;
    new cdk.CfnOutput(this, 'Url', { value: url, description: 'App (handsets), API and console at /console/' });
    new cdk.CfnOutput(this, 'ConsoleUrl', { value: `${url}/console/` });
    new cdk.CfnOutput(this, 'DeviceTokenCommand', { value: `aws secretsmanager get-secret-value --region ${this.region} --secret-id ${deviceToken.secretName} --query SecretString --output text` });
    new cdk.CfnOutput(this, 'ConsoleTokenCommand', { value: `aws secretsmanager get-secret-value --region ${this.region} --secret-id ${consoleToken.secretName} --query SecretString --output text` });
    new cdk.CfnOutput(this, 'PhotoBucket', { value: photos.bucketName, description: 'Evidence photos (kept if the stack is destroyed)' });
    new cdk.CfnOutput(this, 'ReleaseBucket', { value: releases.bucketName, description: 'Android releases (APKs, web bundles, latest.json)' });
    new cdk.CfnOutput(this, 'ReleaseCiRoleArn', { value: releaseCi.roleArn, description: 'GitHub repository variable AWS_RELEASE_ROLE_ARN' });
    new cdk.CfnOutput(this, 'TestIssues', { value: props.testIssues ? 'on' : 'off', description: 'PLATEWATCH_TEST_ISSUES: on while live issuance is not approved; change with -c testIssues=off' });
    new cdk.CfnOutput(this, 'ListMode', { value: props.listMode, description: 'PLATEWATCH_LIST_MODE: change with -c listMode=enforcementmaps' });
    // One-off server commands (create-context, list-contexts, create-account, move-data) run as a task
    // of the server's own definition, in its subnets and security group (so RDS lets it in).
    const runTask = [
      `aws ecs run-task --region ${this.region} --cluster ${cluster.clusterName} --launch-type FARGATE`,
      `--task-definition ${service.taskDefinition.family}`,
      `--network-configuration "awsvpcConfiguration={subnets=[${vpc.publicSubnets.map((x) => x.subnetId).join(',')}],securityGroups=[${service.service.connections.securityGroups.map((g) => g.securityGroupId).join(',')}],assignPublicIp=ENABLED}"`,
      `--overrides '{"containerOverrides":[{"name":"web","command":["node","dist-server/server.mjs","list-contexts"]}]}'`,
    ].join(' ');
    new cdk.CfnOutput(this, 'ClusterName', { value: cluster.clusterName });
    new cdk.CfnOutput(this, 'ServiceName', { value: service.service.serviceName, description: 'Restart: aws ecs update-service --cluster <ClusterName> --service <ServiceName> --force-new-deployment' });
    new cdk.CfnOutput(this, 'RunTaskCommand', { value: runTask, description: 'One-off server command (replace list-contexts with create-context, create-account …); see deploy/aws/README.md' });
    new cdk.CfnOutput(this, 'LogGroupHint', { value: 'CloudWatch Logs → log groups containing "PlateWatchApp-Server"' });
  }

  /**
   * Review R3 (22/12/2026): alarms by email. The server down (no healthy task behind the load
   * balancer), the safety watchdog failing or stalled (server/main.ts logs "[watchdog] error" and
   * "[watchdog] stale"), database CPU high or storage low. Each alarm also says when it clears.
   */
  private alarms(email: string, service: ecsPatterns.ApplicationLoadBalancedFargateService, db: rds.DatabaseInstance, logGroup: logs.ILogGroup) {
    const topic = new sns.Topic(this, 'Alarms', { displayName: 'PlateWatch alarms' });
    topic.addSubscription(new subs.EmailSubscription(email));
    const act = new cwActions.SnsAction(topic);
    const add = (a: cloudwatch.Alarm) => { a.addAlarmAction(act); a.addOkAction(act); };
    add(new cloudwatch.Alarm(this, 'ServerDown', {
      alarmDescription: 'PlateWatch: no healthy server task. Handsets cannot sync, consoles see no alerts, the watchdog is not running.',
      metric: service.targetGroup.metrics.healthyHostCount({ period: cdk.Duration.minutes(1), statistic: 'Minimum' }),
      threshold: 1, comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD, evaluationPeriods: 2,
      treatMissingData: cloudwatch.TreatMissingData.BREACHING,
    }));
    const watchdog = new logs.MetricFilter(this, 'WatchdogProblems', {
      logGroup, metricNamespace: 'PlateWatch', metricName: 'WatchdogProblems',
      filterPattern: logs.FilterPattern.anyTerm('[watchdog] error', '[watchdog] stale'), metricValue: '1', defaultValue: 0,
    });
    add(new cloudwatch.Alarm(this, 'WatchdogFailing', {
      alarmDescription: 'PlateWatch: the safety watchdog reported an error or has not completed a pass for a minute. Overdue hot-list answers may not raise a soft Code 1. See the server log and /api/health.',
      metric: watchdog.metric({ period: cdk.Duration.minutes(1), statistic: 'Sum' }),
      threshold: 1, comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD, evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    }));
    add(new cloudwatch.Alarm(this, 'DatabaseCpu', {
      alarmDescription: 'PlateWatch: database CPU above 80% for 15 minutes.',
      metric: db.metricCPUUtilization({ period: cdk.Duration.minutes(5) }),
      threshold: 80, comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD, evaluationPeriods: 3,
    }));
    add(new cloudwatch.Alarm(this, 'DatabaseStorage', {
      alarmDescription: 'PlateWatch: database free storage below 2 GB (it grows to 50 GB on its own; past that, raise maxAllocatedStorage).',
      metric: db.metricFreeStorageSpace({ period: cdk.Duration.minutes(5) }),
      threshold: 2 * 1024 ** 3, comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD, evaluationPeriods: 1,
    }));
  }
}
