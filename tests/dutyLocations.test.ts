import { expect, it } from 'vitest';
import { DutyLocations } from '../server/dutyLocations';
import type { Principal } from '../server/principal';

function fixture() {
  const people = ['a', 'b', 'c'].map(id => ({
    id, account: 'account-' + id, duty: 'shift-' + id, context: 'parking', officer: true,
  }));
  const [a, b, c] = people.map((m): Principal => ({
    userId: m.account, contextId: m.context, name: m.id, officerNumber: m.id, role: 'OFFICER',
  })) as [Principal, Principal, Principal];
  let members = people;
  let duringAudit = () => {};
  const feed = new DutyLocations('parking', async p => {
    const self = members.find(m => m.account === p.userId);
    if (!self) throw new Error('Signed off');
    return { self, members };
  }, async () => duringAudit(), () => 1000);
  return { a, b, c, feed, onAudit: (fn: () => void) => { duringAudit = fn; },
    end: (id: string) => { members = members.filter(m => m.id !== id); } };
}
const point = { lat: -37, lng: 145, at: 900 };

it('limits named shares to selected peers, replaces recipients and clears the point on stop', async () => {
  const { feed, a, b, c } = fixture();
  await feed.share(a, ['b', 'b']);
  await feed.publish(a, point);
  expect(await feed.incoming(b)).toEqual([{ id: 'a', started: 1000 }]);
  expect(await feed.incoming(c)).toEqual([]);
  expect(await feed.read(b, 'a')).toEqual(point);
  expect(await feed.read(c, 'a')).toBeNull();
  await expect(feed.share(a, ['c', 'unknown'])).rejects.toThrow();
  expect(await feed.read(c, 'a')).toBeNull();
  await feed.share(a, ['c']);
  expect(await feed.read(b, 'a')).toBeNull();
  expect(await feed.read(c, 'a')).toEqual(point);
  await feed.share(a, []);
  expect(await feed.incoming(c)).toEqual([]);
  await feed.share(a, ['c']);
  expect(await feed.read(c, 'a')).toBeNull();
});

it('rechecks both participants after audit before disclosing a position', async () => {
  for (const id of ['a', 'b']) {
    const { feed, a, b, end, onAudit } = fixture();
    await feed.share(a, ['b']);
    await feed.publish(a, point);
    onAudit(() => end(id));
    await expect(feed.read(b, 'a')).rejects.toThrow();
  }
});

it('shows only participant requests and removes stopped grants from both views', async () => {
  const { feed, a, b, c } = fixture();
  const id = await feed.request(a, 'b');
  await feed.answer(b, 'a', id, 'standby');
  expect(await feed.requests(c)).toEqual([]);
  expect(await feed.requests(b)).toEqual([{
    peerId: 'a', requestId: id, incoming: true, standby: true, phase: 'pending', expiresAt: 961000,
  }]);
  await feed.answer(b, 'a', id, 'approve');
  expect(await feed.requests(a)).toEqual([{
    peerId: 'b', requestId: id, incoming: false, standby: false, phase: 'approved', expiresAt: 301000,
  }]);
  await feed.share(b, []);
  expect(await feed.requests(a)).toEqual([]);
  expect(await feed.requests(b)).toEqual([]);
});
