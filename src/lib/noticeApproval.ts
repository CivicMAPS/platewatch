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
export function requireTestBackend(scope: string) {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}$/.test(scope))
    throw new Error('Live issue is blocked pending council wording and physical print approval. Use the isolated test server for synthetic records.');
}
