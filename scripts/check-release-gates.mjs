#!/usr/bin/env node
/**
 * Release gates (release-gates.json). Exits 1 while any gate is open, so a release is not signed or
 * published. A gate is closed by recording what satisfied it, after the owner approves:
 *   "satisfiedBy": { "pr": "https://github.com/TechCorp25/CivicMaps-rebuild/pull/<n>",
 *                    "mergeCommit": "<40-character commit on that repository's main>",
 *                    "approvedBy": "<who approved the release>" }
 *
 *   node scripts/check-release-gates.mjs [release-gates.json]
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? new URL('../release-gates.json', import.meta.url);
const { gates } = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(gates)) {
  console.error('release-gates.json: "gates" must be a list.');
  process.exit(1);
}

const problems = [];
for (const g of gates) {
  const s = g.satisfiedBy;
  if (!s) { problems.push(`${g.id}: open. Requires: ${g.requires}`); continue; }
  if (!/^https:\/\/github\.com\/TechCorp25\/CivicMaps-rebuild\/pull\/\d+$/i.test(s.pr ?? '')) problems.push(`${g.id}: satisfiedBy.pr must be a TechCorp25/CivicMaps-rebuild pull request URL.`);
  if (!/^[0-9a-f]{40}$/.test(s.mergeCommit ?? '')) problems.push(`${g.id}: satisfiedBy.mergeCommit must be a full 40-character commit hash.`);
  if (!String(s.approvedBy ?? '').trim()) problems.push(`${g.id}: satisfiedBy.approvedBy is required.`);
}

if (problems.length) {
  console.error(`Release blocked by ${problems.length} gate problem(s) (release-gates.json):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Release gates: all ${gates.length} satisfied.`);
