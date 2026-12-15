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

export function requireTestBackend(scope: string) {
  if (!isTestBackend(scope))
    throw new Error('Live issue is blocked pending council wording and physical print approval. Use the isolated test server for synthetic records.');
}

/** Preserve the posting route for existing issues while live street copies are blocked. */
export function checkService(scope: string, method: 'hand' | 'affix' | 'post', copies: number) {
  if (method === 'post') return;
  requireTestBackend(scope);
  if (!Number.isSafeInteger(copies) || copies < 1) throw new Error('Confirm the physical copy before recording service.');
}
