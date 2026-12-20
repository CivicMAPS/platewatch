import type { Fix } from '../../components/ui';

export type InfRow = { number: string; plate?: string | null; offenceCode?: string | null; status: string; issuedAt?: number | null; officerNumber?: string | null; service?: Service | null };
export type Service = {
  method: string; servedAt?: number; prints?: number; plannedMethod?: string | null; changeReason?: string | null; driverDescription?: string | null;
  location?: Fix | null; postedAt?: number | null; postedBy?: string | null;
  affixPhoto?: { id: string; uploaded: boolean; capturedAt: number; timeSource?: string; sha256: string } | null;
};
export type Infringement = InfRow & {
  internalVariant?: string | null; variantSource?: string | null; shortfallMinutes?: number | null; timeFrom?: number; offenceAt?: number | null; timeTo?: number | null;
  caseClass: string; location?: { street: string; fromStreet: string; toStreet: string; side: string; displayId?: string } | null;
  vehicle?: { registrationState?: string; registrationType?: string; make?: string; type?: string; colour?: string } | null; notes?: string | null;
  evidenceOverride?: { reason: string } | null; rejection?: { message: string; code: string } | null; reissueOf?: string | null; reissuedBy?: string | null;
  voidRequest?: { reason: string; note?: string | null; decision?: string | null; decidedBy?: string | null } | null;
};
export type ReviewRequest = {
  id: string; reference: string; number: string; status: string; grounds: string; explanation: string; name: string; email: string; phone?: string | null;
  createdAt: number; closedAt?: number | null; closedBy?: string | null; outcome?: string | null;
};
export type OnlinePayment = { amountCents: number; status: string; livemode: boolean; createdAt: number; settledAt?: number | null; problem?: string | null };
export type InfDetail = {
  infringement: Infringement; service?: Service | null;
  evidence: { role: string; scanId: string; uploaded: boolean; sha256: string }[];
  photos?: { id: string; role: string; source: string; capturedAt: number; timeSource?: string; location?: Fix | null; sha256: string; uploaded: boolean }[];
  reviewRequests?: ReviewRequest[]; onlinePayments?: OnlinePayment[];
  events: { action: string; at: number; actor: string; actor_role: string; reason?: string | null }[];
  statements: { type: string; hash: string; prevHash: string; receivedAt: number }[];
};
