/** Future adapter target for the CivicMAPS matrix. Approval must be verified
 * against the issuing authority and recorded issue date, never inferred from local text. */
export interface ApprovedNotice {
  jurisdiction: string;
  council: string;
  offenceCode: string;
  abbreviated: string;
  authoritative: string;
  legislation: string;
  penalty: string;
  payment: string;
  review: string;
  court: string;
  effectiveFrom: string;
  effectiveUntil?: string;
  templateRevision: string;
}

/** No approved matrix or verified stationery is installed. Restrict the standalone
 * wizard to an isolated loopback fixture (including adb reverse for handset tests). */
export const isTestBackend = (scope: string) => /^https?:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}$/.test(scope);

/**
 * The /api/health feature of a test server (owner 15/12/2026: PLATEWATCH_TEST_ISSUES=on). Against
 * it the signed release issues and prints test notices, each marked TEST - NOT A VALID NOTICE, so
 * the whole enforcement workflow can be tested end to end before live issuance is approved.
 */
export const TEST_ISSUES_FEATURE = 'test-issues';

/** Whether notices may be issued here: a loopback test server, or a server in test issue mode. */
export const testIssueAllowed = (scope: string, serverTestMode: boolean) => isTestBackend(scope) || serverTestMode;

export function requireTestBackend(scope: string, serverTestMode = false) {
  if (!testIssueAllowed(scope, serverTestMode))
    throw new Error('Live issue is blocked pending council wording and physical print approval. Connect to a server in test mode to issue test notices.');
}

/**
 * Preserve the posting route for existing issues while live street copies are blocked. A test
 * notice (signed as a test record) may always be printed: it is marked as not valid.
 */
export function checkService(scope: string, method: 'hand' | 'affix' | 'post', copies: number, testRecord = false) {
  if (method === 'post') return;
  if (!testRecord) requireTestBackend(scope);
  if (!Number.isSafeInteger(copies) || copies < 1) throw new Error('Confirm the physical copy before recording service.');
}
