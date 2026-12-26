// Local aggregate only. A reviewed outcome can be checked against the original
// capture, while a skipped review has no independent correction label.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function calibration(events, threshold = 90) {
  if (!Array.isArray(events) || ![80, 85, 90, 95, 100].includes(threshold)) throw new Error('Expected diagnostic events and a supported review threshold');
  let automatic = 0, reviewed = 0, above = 0, correctedAbove = 0, missing = 0;
  let oVotes = 0, qVotes = 0;
  const scores = { O: [], 0: [], Q: [], D: [] };
  for (const e of events) {
    if (e.kind === 'review_auto') automatic++;
    if (e.kind !== 'record' || e.engine !== 'patrol') continue;
    if (!Number.isFinite(e.captureScore) || typeof e.captureCorrected !== 'boolean') { missing++; continue; }
    reviewed++;
    if (e.captureScore >= threshold) {
      above++;
      if (e.captureCorrected) correctedAbove++;
    }
    // The silent Q tail check, by the character the officer confirmed.
    for (const t of e.tails ?? []) if (Number.isFinite(t.score)) scores[e.plate?.[t.at]]?.push(t.score);
    for (const [plate, count] of Object.entries(e.votes ?? {})) {
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      if (plate.includes('O')) oVotes += count;
      if (plate.includes('Q')) qVotes += count;
    }
  }
  const tails = Object.fromEntries(Object.entries(scores).filter(([, v]) => v.length).map(([c, v]) => {
    v.sort((a, b) => a - b);
    return [c, { plates: v.length, lowest: v[0], middle: v[v.length >> 1], highest: v[v.length - 1] }];
  }));
  return { threshold, automatic, reviewed, missing, automaticShare: automatic + reviewed + missing ? automatic / (automatic + reviewed + missing) : null,
    above, correctedAbove, oVotes, qVotes, tails };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  if (input.schema !== 'platewatch-diagnostics') throw new Error('Expected PlateWatch diagnostics');
  console.log(JSON.stringify(calibration(input.events, Number(process.argv[3] ?? 90)), null, 2));
}
