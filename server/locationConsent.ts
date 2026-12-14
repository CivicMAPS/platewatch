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
type Log = (event: { action: string; context: string; caller: string; subject: string }) => Promise<void>;

export function pulsePhase(requested: number, now: number) {
  const age = now - requested;
  if (age < 0 || age >= 16 * MINUTE) return 'declined';
  if (age >= 15 * MINUTE) return 'grace';
  return age >= 10 * MINUTE ? 'reminder2' : age >= 5 * MINUTE ? 'reminder1' : 'pending';
}

/** Fail closed on restart. No point, bearer token or raw request enters the audit record. */
export class LocationConsent {
  private readonly points = new Map<string, Point>();
  private readonly audiences = new Map<string, Set<string>>();
  private readonly pulses = new Map<string, Pulse>();

  constructor(private readonly context: string, private readonly audit: Log,
    private readonly active: (member: DutyMember) => boolean, private readonly now = Date.now) {}

  private allowed(m: DutyMember) {
    return !!this.context && m.context === this.context && !!m.account && !!m.duty && this.active(m);
  }

  private check(caller: DutyMember, subject: DutyMember) {
    if (!this.allowed(caller) || !this.allowed(subject)) throw new Error('Current duty in the same context required');
  }

  private async log(action: string, caller: DutyMember, subject: DutyMember) {
    this.check(caller, subject);
    await this.audit({ action, context: this.context, caller: caller.account, subject: subject.account });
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

  share(member: DutyMember, recipients: DutyMember[]) {
    this.check(member, member);
    for (const recipient of recipients) this.check(member, recipient);
    this.audiences.set(key(member), new Set(recipients.map(key)));
  }

  async request(viewer: DutyMember, target: DutyMember) {
    await this.log('pulse.request', viewer, target);
    const id = pair(viewer, target);
    this.expire();
    const current = this.pulses.get(id);
    if (current) return current.requestId;
    const requestId = crypto.randomUUID();
    this.pulses.set(id, { requestId, viewer: key(viewer), target: key(target), requested: this.now() });
    return requestId;
  }

  async answer(target: DutyMember, viewer: DutyMember, requestId: string, reply: Reply) {
    const id = pair(viewer, target);
    const pending = this.pulses.get(id);
    await this.log('pulse.' + reply, target, viewer);
    this.expire();
    if (!pending || pending.requestId !== requestId || pending !== this.pulses.get(id) || pending.approved !== undefined) throw new Error('No pending request');
    if (reply === 'decline') this.pulses.delete(id);
    else if (reply === 'standby') pending.standby = true;
    else if (reply === 'approve') pending.approved = this.now();
  }

  async read(viewer: DutyMember, target: DutyMember, requestId?: string) {
    await this.log('position.read', viewer, target);
    this.expire();
    const subject = key(target);
    const grant = this.pulses.get(pair(viewer, target));
    if (requestId !== undefined) {
      if (grant?.approved === undefined || grant.requestId !== requestId) return null;
    } else if (key(viewer) !== subject && !this.audiences.get(subject)?.has(key(viewer))) return null;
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
    this.points.delete(id);
    this.audiences.delete(id);
    for (const recipients of this.audiences.values()) recipients.delete(id);
    for (const [k, p] of this.pulses) if (p.viewer === id || p.target === id) this.pulses.delete(k);
  }
}
