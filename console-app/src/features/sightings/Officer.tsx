import { officerOf, type OfficerOf } from './drawerLogic';

/** The officer by number only (owner, 21/12/2026); a number not verified at capture says so on hover. */
export function Officer({ s }: { s: OfficerOf }) {
  const o = officerOf(s);
  return o.note ? <span className="underline decoration-dotted" title={o.note}>{o.text}</span> : <>{o.text}</>;
}
