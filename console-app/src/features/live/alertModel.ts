import type { Fix } from '../../lib/fix';

/** Officer-safety alerts (S3 3b), as /api/console/alerts returns them. */
export type Alert = {
  id: string; kind: 'code1' | 'soft_code1'; status: string; forMe?: boolean;
  raisedAt: number; raisedBy?: string; cause?: string; acknowledgedAt?: number | null; acknowledgedBy?: string | null;
  officerResponse?: string | null; handsetStatus?: 'pending' | 'revoked'; officerName?: string | null; officerNumber: string; team?: string | null; branch?: string;
  location?: Fix | null; outcome?: string | null; escalatedTo?: string | null; recipients?: { roles?: string[]; fallback?: boolean; uncovered?: boolean; reason?: string } | null;
  hit?: { plate: string; entry?: HotEntry | null } | null;
};
export type HotEntry = { riskLevel?: string; alertMessage?: string; make?: string; type?: string; colour?: string; ownerDescription?: string; reportedBy?: string; listName?: string };

/** The alert came from a handset the council has not approved: still a real alert until dispatch says otherwise. */
export const HANDSET_LABEL = { pending: 'Handset waiting for approval', revoked: 'Handset revoked' } as const;

/** An alert still waiting for someone. */
export const OPEN = new Set(['active', 'radio_requested', 'acknowledged']);
