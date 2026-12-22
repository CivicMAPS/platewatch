import { describe, expect, it } from 'vitest';
import { MAX_LIST_PAGES, fetchAllLists, type ListSummary, type ListsResponse } from '../console-app/src/features/lists/listLogic';

const list = (id: string, name: string, type = 'hot', source = 'system'): ListSummary =>
  ({ id, type, source, name, entries: 0, updatedAt: 0, payStay: [], meters: [], codes: [] });

describe('console fetches every list page (review F5)', () => {
  it('follows next until the last page, keeps name duplicates from the first and sorts as the page shows', async () => {
    const pages: Record<string, ListsResponse> = {
      '/api/console/lists': { mode: 'development', council: 'com', total: 3, truncated: true, next: 'b', nameDuplicates: [{ type: 'hot', ids: ['a', 'c'] }], lists: [list('a', 'Zed'), list('b', 'Alpha', 'allow')] },
      '/api/console/lists?after=b': { mode: 'development', council: 'com', truncated: false, nameDuplicates: [], lists: [list('c', 'Zed')] },
    };
    const asked: string[] = [];
    const out = await fetchAllLists(async (p) => { asked.push(p); return pages[p]!; });
    expect(asked).toEqual(['/api/console/lists', '/api/console/lists?after=b']);
    expect(out.lists.map((l) => l.id)).toEqual(['b', 'a', 'c']);
    expect(out).toMatchObject({ total: 3, truncated: false, nameDuplicates: [{ ids: ['a', 'c'] }] });
    expect(out.next).toBeUndefined();
  });

  it('stops at the page limit and says the summary is incomplete', async () => {
    let n = 0;
    const out = await fetchAllLists(async () => ({ mode: 'development', council: null, nameDuplicates: [], truncated: true, next: `p${++n}`, lists: [list(`l${n}`, 'x')] }));
    expect(n).toBe(MAX_LIST_PAGES);
    expect(out.truncated).toBe(true);
  });
});
