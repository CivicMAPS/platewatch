/**
 * WS4 D11–D16. The transport must resolve these identifiers from the authenticated
 * principal and current duty session on every call. Never accept a member from JSON.
 */
export interface DutyMember {
  context: string;
  account: string;
  duty: string;
}

const MINUTE = 60000;
const lifetime = 5 * MINUTE;
const key = (m: DutyMember) => JSON.stringify([m.context, m.account, m.duty]);
const pair = (viewer: DutyMember, target: DutyMember) => JSON.stringify([key(viewer), key(target)]);
type Point = { lat: number; lng: number; at: number };
type Reply = 'approve' | 'decline' | 'standby';
type Pulse = { requestId: string; viewer: string; target: string; requested: number; approved?: number; standby?: boolean };
export type LocationAudit = (event: { action: string; context: string; caller: string; subject: string }) => Promise<void>;

export function pulsePhase(requested: number, now: number) {
  const age = now - requested;
  if (age < 0 || age >= 16 * MINUTE) return 'declined';
  if (age >= 15 * MINUTE) return 'grace';
  return age >= 10 * MINUTE ? 'reminder2' : age >= 5 * MINUTE ? 'reminder1' : 'pending';
}

/** Fail closed on restart. No point, bearer token or raw request enters the audit record. */
export class LocationConsent {
  private readonly points = new Map<string, Point>();
  private readonly visible = new Set<string>();
  private readonly audiences = new Map<string, { started: number; recipients: Set<string> }>();
  // Stop/sign-off can race the asynchronous request audit, before a pulse exists.
  private readonly requesting = new Set<{ viewer: string; target: string }>();
  private readonly pulses = new Map<string, Pulse>();

  constructor(private readonly context: string, private readonly audit: LocationAudit,
    private readonly active: (member: DutyMember) => boolean, private readonly now = Date.now) {}

  private allowed(m: DutyMember) {
    return !!this.context && m.context === this.context && !!m.account && !!m.duty && this.active(m);
  }

  private check(caller: DutyMember, subject: DutyMember) {
    if (!this.allowed(caller) || !this.allowed(subject)) throw new Error('Current duty in the same context required');
  }

  private async log(action: string, caller: DutyMember, subject: DutyMember, recheck?: () => Promise<void>) {
    this.check(caller, subject);
    await this.audit({ action, context: this.context, caller: caller.account, subject: subject.account });
    await recheck?.();
    this.check(caller, subject);
  }

  publish(member: DutyMember, point: Point) {
    this.check(member, member);
    const age = this.now() - point.at;
    if (!(Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 &&
        Math.abs(point.lng) <= 180 && Number.isFinite(point.at) && age >= 0 && age < lifetime)) throw new Error('Invalid position');
    const previous = this.points.get(key(member));
    if (!previous || previous.at < point.at) this.points.set(key(member), { lat: point.lat, lng: point.lng, at: point.at });
  }

  /** Session-scoped only. The transport must resolve the current branch before calling. */
  setVisible(member: DutyMember, enabled: boolean) {
    this.check(member, member);
    if (enabled === true) this.visible.add(key(member));
    else this.visible.delete(key(member));
  }

  share(member: DutyMember, recipients: DutyMember[]) {
    this.check(member, member);
    const id = key(member);
    for (const recipient of recipients) {
      this.check(member, recipient);
      if (recipient.account === member.account) throw new Error('Choose another officer');
    }
    if (!recipients.length) {
      this.audiences.delete(id);
      return;
    }
    const started = this.audiences.get(id)?.started ?? this.now();
    this.audiences.set(id, { started, recipients: new Set(recipients.map(key)) });
  }

  sharedSince(viewer: DutyMember, target: DutyMember) {
    this.check(viewer, target);
    const share = this.audiences.get(key(target));
    return share?.recipients.has(key(viewer)) ? share.started : null;
  }

  /** Stop all outgoing visibility without ending the viewer's incoming shares. */
  stop(member: DutyMember) {
    const id = key(member);
    this.points.delete(id);
    this.visible.delete(id);
    this.audiences.delete(id);
    for (const r of this.requesting) if (r.target === id) this.requesting.delete(r);
    for (const [k, p] of this.pulses) if (p.target === id) this.pulses.delete(k);
  }

  async request(viewer: DutyMember, target: DutyMember, recheck?: () => Promise<void>) {
    if (viewer.account === target.account) throw new Error('Choose another officer');
    const attempt = { viewer: key(viewer), target: key(target) };
    this.requesting.add(attempt);
    try {
      await this.log('pulse.request', viewer, target, recheck);
      if (!this.requesting.has(attempt)) throw new Error('Request cancelled');
    } finally {
      this.requesting.delete(attempt);
    }
    const id = pair(viewer, target);
    this.expire();
    const current = this.pulses.get(id);
    if (current) return current.requestId;
    const requestId = crypto.randomUUID();
    this.pulses.set(id, { requestId, ...attempt, requested: this.now() });
    return requestId;
  }

  async answer(target: DutyMember, viewer: DutyMember, requestId: string, reply: Reply, recheck?: () => Promise<void>) {
    const id = pair(viewer, target);
    const pending = this.pulses.get(id);
    if (reply !== 'approve' && reply !== 'decline' && reply !== 'standby') throw new Error('Invalid response');
    await this.log('pulse.' + reply, target, viewer, recheck);
    this.expire();
    if (!pending || pending.requestId !== requestId || pending !== this.pulses.get(id) || pending.approved !== undefined) throw new Error('No pending request');
    if (reply === 'decline') this.pulses.delete(id);
    else if (reply === 'standby') pending.standby = true;
    else if (reply === 'approve') pending.approved = this.now();
  }

  /** Find only this duty session's requests. Resolve staff IDs from the current roster. */
  requests(caller: DutyMember, peers: readonly (DutyMember & { id: string })[]) {
    this.check(caller, caller);
    this.expire();
    const self = key(caller);
    const ids = new Map(peers.filter(m => this.allowed(m)).map(m => [key(m), m.id]));
    return [...this.pulses.values()].flatMap(pulse => {
      if (pulse.viewer !== self && pulse.target !== self) return [];
      const peerId = ids.get(pulse.viewer === self ? pulse.target : pulse.viewer);
      return peerId ? [{ peerId, requestId: pulse.requestId, ...this.status(pulse, self) }] : [];
    });
  }

  /** Only the two participants may inspect a request. No coordinates in status responses. */
  pulseStatus(caller: DutyMember, peer: DutyMember, requestId: string) {
    this.check(caller, peer);
    this.expire();
    const pulse = [this.pulses.get(pair(caller, peer)), this.pulses.get(pair(peer, caller))]
      .find(p => p?.requestId === requestId);
    return pulse ? this.status(pulse, key(caller)) : null;
  }

  private status(pulse: Pulse, caller: string) {
    return {
      incoming: pulse.target === caller,
      standby: pulse.approved === undefined && !!pulse.standby,
      phase: pulse.approved === undefined ? pulsePhase(pulse.requested, this.now()) : 'approved',
      expiresAt: pulse.approved === undefined ? pulse.requested + 16 * MINUTE : pulse.approved + lifetime,
    };
  }

  async read(viewer: DutyMember, target: DutyMember, requestId?: string, recheck?: () => Promise<void>) {
    await this.log('position.read', viewer, target, recheck);
    this.expire();
    const subject = key(target);
    const grant = this.pulses.get(pair(viewer, target));
    if (requestId !== undefined) {
      if (grant?.approved === undefined || grant.requestId !== requestId) return null;
    } else if (key(viewer) !== subject && !this.visible.has(subject) && !this.audiences.get(subject)?.recipients.has(key(viewer))) return null;
    const point = this.points.get(subject);
    return point ? { ...point } : null;
  }

  /** Run periodically and before any reads. */
  expire() {
    const now = this.now();
    for (const [id, point] of this.points) if (now < point.at || now - point.at >= lifetime) this.points.delete(id);
    for (const [id, pulse] of this.pulses) {
      if (pulse.approved !== undefined ? now < pulse.approved || now - pulse.approved >= lifetime :
        pulsePhase(pulse.requested, now) === 'declined') this.pulses.delete(id);
    }
  }

  clear(member: DutyMember) {
    const id = key(member);
    this.stop(member);
    for (const [sender, share] of this.audiences) {
      share.recipients.delete(id);
      if (!share.recipients.size) this.audiences.delete(sender);
    }
    for (const r of this.requesting) if (r.viewer === id) this.requesting.delete(r);
    for (const [k, p] of this.pulses) if (p.viewer === id) this.pulses.delete(k);
  }
}
