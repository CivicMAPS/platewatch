# WS2 · Workplan

Branch: `claude/console-ws2-sightings-filters`. AGENTS.md workflow applies.

## Part A: server (can start before WS1 is built)

1. **API.** Extend `GET /api/console/scans` in `server/app.ts` with `page`, `size`, `from`, `to` (council dates, `YYYY-MM-DD`), `today=1`, `area` (`pe:<zone>` or `rp:<rpa>`), `offence`, `officer`. All parameters validated; unknown values give 400. Response adds `total`, `page`, `size`. The existing `limit` keeps working for older callers.
2. **Query.** One parameterised SQL statement built from the set filters, joined with AND. Area through `scans.list_id → lists`; offence through `infringements` (by scan id) and the scan's warning; officer on `scans.officer_number`. Dates converted from the council time zone on the server, never in the browser.
3. **Filter options.** New `GET /api/console/sightings/filters` returning PE areas, RP areas, offence types and officers for this council context only (staff auth, same tenancy scoping as other console routes).
4. **Indexes.** New migration (next number) adding indexes for `scans(captured_at desc, id)`, `scans(officer_number, captured_at desc)` and `scans(list_id, captured_at desc)`; checked with `EXPLAIN` on 100,000 synthetic scans.
5. **Tests** in `tests/server.test.ts`: each filter alone, all filters together, an empty result, paging edges, a day boundary in Melbourne time (including daylight saving), another council's areas and officers never returned, bad input rejected.

## Part B: user interface (after WS1)

6. Filter bar above the table using WS1's `dateRange`, `combo` and `pager`; "Clear filters"; the count of active filters.
7. State in the address (`#sightings?from=…&officer=…&page=2`); back and forward work.
8. Smoke checks: each filter, combined filters, Today only, paging, clearing, reload keeps the view.

## Then

Local checks (typecheck, full Vitest on PostgreSQL 16, `server:build`, smoke tests), PR, CI and Codex clear, merge on the owner's request.

## Estimate

Part A about 1 session; Part B about 1 session.
