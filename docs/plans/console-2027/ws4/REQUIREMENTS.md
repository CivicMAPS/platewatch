# WS4 · Expectations and requirements

## Must

- Code 1 and soft Code 1 handling works exactly as on today's Live page (same actions, same audit), and stays visible from every page.
- Only this council's officers, alerts and data; officer positions only while on duty.
- The panel collapses to give the map the full width, as in CommandMAPS.
- Works on a phone (panel becomes a bottom sheet) and on a wall screen.
- Owner UI rules: glanceable, no repeats, brief text.

## Decisions needed

1. Map provider (shared with WS1 and WS3).
2. KPI tiles: confirm the five proposed (officers on duty, sightings today, infringements today, to post, open reviews).
3. Should the dashboard show today's sightings on the map by default, or only on a toggle? Proposal: toggle, off by default, to keep the map readable.

## Done when

- The owner has approved the designs and the built page matches them.
- The Code 1 smoke checks pass unchanged from the Live page.
- Checks pass locally and in CI; Codex clear on the head commit; merged on the owner's request.
