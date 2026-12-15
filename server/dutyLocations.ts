import { HttpError } from './http';
import { LocationConsent, type DutyMember, type LocationAudit } from './locationConsent';
import type { Principal } from './principal';

type Member = DutyMember & { id: string; officer: boolean };
type Roster = { self: Member; members: Member[] };
const refused = () => new HttpError(403, 'location_access', 'Current duty and location access required.');

/**
 * Internal S4 operations. Only the authenticated principal and context staff IDs enter here.
 * Keep one instance per context. No routes or background publishing are enabled by this class.
 */
export class DutyLocations {
  private readonly feed: LocationConsent;
  private readonly active = new Map<string, DutyMember>();

  constructor(private readonly context: string, private readonly lookup: (p: Principal) => Promise<Roster>,
    audit: LocationAudit, now = Date.now) {
    this.feed = new LocationConsent(context, audit, m => this.active.get(m.account)?.duty === m.duty, now);
  }

  expire() { this.feed.expire(); }

  clear(account: string) {
    const member = this.active.get(account);
    if (member) this.feed.clear(member);
    this.active.delete(account);
  }

  private async roster(p: Principal) {
    if (p.contextId !== this.context) throw refused();
    const { self, members } = await this.lookup(p);
    const current = new Map(members.map(m => [m.account, m]));
    for (const [account, prior] of this.active) {
      if (current.get(account)?.duty !== prior.duty) this.clear(account);
    }
    for (const m of members) this.active.set(m.account, { account: m.account, context: m.context, duty: m.duty });
    this.feed.expire();
    return { self, members };
  }

  private async pair(p: Principal, staffId: string, responding = false) {
    const { self, members } = await this.roster(p);
    const peer = members.find(m => m.id === staffId && m.account !== self.account);
    if (!peer || !(responding ? self : peer).officer) throw refused();
    // Duty, grants, or the underlying session can change during the durable audit.
    const recheck = async () => {
      const fresh = await this.roster(p);
      if (fresh.self.duty !== self.duty || !fresh.members.some(m =>
        m.account === peer.account && m.duty === peer.duty && m.officer === peer.officer)) throw refused();
    };
    return { self, peer, recheck };
  }

  async share(p: Principal, staffIds: string[]) {
    const { self, members } = await this.roster(p);
    if (!self.officer) throw refused();
    const recipients = [...new Set(staffIds)].map(id => {
      const peer = members.find(m => m.id === id && m.officer && m.account !== self.account);
      if (!peer) throw refused();
      return peer;
    });
    if (recipients.length) this.feed.share(self, recipients);
    else this.feed.stop(self);
  }

  async incoming(p: Principal) {
    const { self, members } = await this.roster(p);
    return members.flatMap(m => {
      const started = this.feed.sharedSince(self, m);
      return started === null ? [] : [{ id: m.id, started }];
    });
  }

  async publish(p: Principal, point: Parameters<LocationConsent['publish']>[1]) {
    const { self } = await this.roster(p);
    if (!self.officer) throw refused();
    this.feed.publish(self, point);
  }

  async requests(p: Principal) {
    const { self, members } = await this.roster(p);
    return this.feed.requests(self, members);
  }

  async request(p: Principal, staffId: string) {
    const { self, peer, recheck } = await this.pair(p, staffId);
    return this.feed.request(self, peer, recheck);
  }

  async answer(p: Principal, staffId: string, id: string, reply: Parameters<LocationConsent['answer']>[3]) {
    const { self, peer, recheck } = await this.pair(p, staffId, true);
    await this.feed.answer(self, peer, id, reply, recheck);
  }

  async read(p: Principal, staffId: string, id?: string) {
    const { self, peer, recheck } = await this.pair(p, staffId);
    return this.feed.read(self, peer, id, recheck);
  }
}
