#!/usr/bin/env node
/**
 * Release gates (release-gates.json). Exits 1 while any gate is open, so a release is not signed or
 * published. Gate types include:
 *
 * - "civicmaps-pr" (default): closed by recording the merged CivicMaps-rebuild pull request, after
 *   the owner approves:
 *     "satisfiedBy": { "pr": "https://github.com/TechCorp25/CivicMaps-rebuild/pull/<n>",
 *                      "mergeCommit": "<40-character commit>", "approvedBy": "<who approved>" }
 *
 * - "server-feature": a deployed PlateWatch server must advertise a feature on its /api/health.
 *   Closed by recording the deployment, after the owner approves:
 *     "satisfiedBy": { "version": "<server version>", "commit": "<40-character commit deployed>",
 *                      "approvedBy": "<who approved>" }
 *   and, unless --offline, the live server must list the feature now. A server that cannot be
 *   reached keeps the gate open.
 *
 * - "notice-approval": council-approved wording and stock and 20 consecutive verified physical
 *   notices (docs/ZQ310-PRINT-VALIDATION.md).
 *
 * A gate with "blocks": "live-issuance" (owner 15/12/2026) does not hold up a release while it is
 * open: the app itself refuses live issues until it is closed (src/lib/noticeApproval.ts). It is
 * reported, and a record that closes it is still checked in full. Any other gate blocks the release.
 *
 *   node scripts/check-release-gates.mjs [--offline] [release-gates.json]
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const file = args.find((a) => !a.startsWith('--')) ?? new URL('../release-gates.json', import.meta.url);
const { gates } = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(gates)) {
  console.error('release-gates.json: "gates" must be a list.');
  process.exit(1);
}

const COMMIT = /^[0-9a-f]{40}$/;
const problems = [];
const notes = [];
/** Gates open that hold up live issuance only, and live checks not made (--offline): named in the summary. */
const issuanceOpen = [];
const skipped = [];

for (const g of gates) {
  const s = g.satisfiedBy;
  const kind = g.kind ?? 'civicmaps-pr';
  if (g.blocks !== undefined && g.blocks !== 'release' && g.blocks !== 'live-issuance') {
    problems.push(`${g.id}: unknown "blocks" ${JSON.stringify(g.blocks)} (release or live-issuance).`);
    continue;
  }
  if (!s && g.blocks === 'live-issuance') { issuanceOpen.push(g.id); notes.push(`${g.id}: open. Live issuance stays blocked in the app; the release is not held up.`); continue; }
  if (!s) { problems.push(`${g.id}: open. Requires: ${g.requires}`); continue; }
  if (!String(s.approvedBy ?? '').trim()) problems.push(`${g.id}: satisfiedBy.approvedBy is required.`);
  if (kind === 'civicmaps-pr') {
    if (!/^https:\/\/github\.com\/TechCorp25\/CivicMaps-rebuild\/pull\/\d+$/i.test(s.pr ?? '')) problems.push(`${g.id}: satisfiedBy.pr must be a TechCorp25/CivicMaps-rebuild pull request URL.`);
    if (!COMMIT.test(s.mergeCommit ?? '')) problems.push(`${g.id}: satisfiedBy.mergeCommit must be a full 40-character commit hash.`);
  } else if (kind === 'notice-approval') {
    if (!Number.isSafeInteger(s.consecutive) || s.consecutive < 20 || !COMMIT.test(s.commit ?? '')
        || !['evidence', 'stockRevision', 'matrixRevision'].every(k => typeof s[k] === 'string' && s[k].trim()))
      problems.push(`${g.id}: require a tested commit, evidence, approved revisions and 20 consecutive physical successes.`);
  } else if (kind === 'server-feature') {
    if (!String(s.version ?? '').trim()) problems.push(`${g.id}: satisfiedBy.version is required.`);
    if (!COMMIT.test(s.commit ?? '')) problems.push(`${g.id}: satisfiedBy.commit must be the full 40-character commit deployed.`);
    if (offline) { skipped.push(g.id); notes.push(`${g.id}: live check of ${g.server} skipped (--offline).`); continue; }
    try {
      const res = await fetch(`${g.server.replace(/\/+$/, '')}/api/health`, { signal: AbortSignal.timeout(15_000) });
      const h = await res.json();
      if (!res.ok || !Array.isArray(h.features) || !h.features.includes(g.feature))
        problems.push(`${g.id}: ${g.server} (version ${h.version ?? 'unknown'}) does not list ${g.feature} (features: ${JSON.stringify(h.features ?? [])}).`);
      else notes.push(`${g.id}: ${g.server} version ${h.version} lists ${g.feature}.`);
    } catch (e) {
      problems.push(`${g.id}: could not reach ${g.server}/api/health (${e.message}); the gate stays open.`);
    }
  } else {
    problems.push(`${g.id}: unknown gate kind ${JSON.stringify(kind)}.`);
  }
}

for (const n of notes) console.log(n);
if (problems.length) {
  console.error(`Release blocked by ${problems.length} gate problem(s) (release-gates.json):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
// The last line is often all an operator reads (review F7, 22/12/2026): it says whether the release may
// go, and separately whether live issuance is still blocked and which live checks were not made.
const met = gates.length - issuanceOpen.length;
console.log([
  `Release gates: the release may go (${met} of ${gates.length} satisfied${skipped.length ? `, ${skipped.length} without the live check (--offline)` : ''}).`,
  issuanceOpen.length ? `LIVE ISSUANCE STAYS BLOCKED: ${issuanceOpen.join(', ')} open.` : 'Live issuance: no gate open.',
].join(' '));
