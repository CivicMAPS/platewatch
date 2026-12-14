/**
 * Which council a list belongs to, from the identifiers the list already carries (WS4 tenancy):
 * a published system list must belong to the council of the context it is published into, so
 * City of Port Phillip kerbs and permits reach CoPP handsets and never a City of Melbourne one.
 *
 * - Timed kerb: its display ID (`com-20567`, `copp-230493`): always council code + asset.
 *   Without one, its extent ID (`copp-228789:west:all`) when that starts with a known council code.
 * - Permit zone: its `councilCode`, else the extent ID as above.
 * - Allow list: the council of every permit in it (`entries[].council.code`).
 * - Hot list: no council (a hot list is the branch's own watch list).
 *
 * A list that names no council is not refused: older lists carry no identifier.
 */

/** Council codes used by released PlateWatch datasets (extent IDs only count with one of these). */
export const KNOWN_COUNCILS: readonly string[] = ['com', 'copp', 'cos', 'mbcc'];

/** Other spellings seen in imported permit files. */
const ALIASES: Record<string, string> = { stonnington: 'cos', melbourne: 'com', 'port-phillip': 'copp', portphillip: 'copp', maribyrnong: 'mbcc' };

export const normaliseCouncil = (code: string): string => {
  const c = code.trim().toLowerCase();
  return ALIASES[c] ?? c;
};

type AnyList = { type?: unknown; displayId?: unknown; externalId?: unknown; councilCode?: unknown; entries?: unknown };

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function fromExtent(externalId: string, known: ReadonlySet<string>): string | undefined {
  const m = /^([a-z][a-z0-9]{1,15})-/.exec(externalId.toLowerCase());
  return m && known.has(m[1]!) ? m[1] : undefined;
}

/** The councils a list names (empty when it names none). */
export function listCouncils(l: AnyList, known: Iterable<string> = KNOWN_COUNCILS): string[] {
  const knownSet = new Set([...known].map(normaliseCouncil));
  const out = new Set<string>();
  if (l.type === 'timed') {
    const m = /^([a-z][a-z0-9]{1,15})-/i.exec(str(l.displayId));
    const c = m ? m[1]!.toLowerCase() : fromExtent(str(l.externalId), knownSet);
    if (c) out.add(normaliseCouncil(c));
  } else if (l.type === 'permit_zone') {
    const c = str(l.councilCode) || fromExtent(str(l.externalId), knownSet) || '';
    if (c) out.add(normaliseCouncil(c));
  } else if (l.type === 'allow' && Array.isArray(l.entries)) {
    for (const e of l.entries) {
      const code = str((e as { council?: { code?: unknown } } | null)?.council?.code);
      if (code) out.add(normaliseCouncil(code));
    }
  }
  return [...out];
}

export interface ForeignList { id: string; name: string; councils: string[] }

/** Lists in a batch that name a council other than `council`. */
export function foreignLists(lists: readonly unknown[], council: string, known: Iterable<string> = KNOWN_COUNCILS): ForeignList[] {
  const target = normaliseCouncil(council);
  const out: ForeignList[] = [];
  for (const raw of lists) {
    if (!raw || typeof raw !== 'object') continue;
    const l = raw as AnyList & { id?: unknown; name?: unknown };
    const councils = listCouncils(l, [...known, target]);
    if (councils.some((c) => c !== target)) out.push({ id: str(l.id), name: str(l.name), councils });
  }
  return out;
}
