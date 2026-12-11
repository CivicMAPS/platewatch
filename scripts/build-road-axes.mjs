#!/usr/bin/env node
/**
 * Build public/geo/com-road-axes.json from the CivicMAPS Rebuild City of Melbourne road reference
 * (data/curated/city-of-melbourne/gis/road-reference-segments.json, 3,974 segments, sourced from
 * the City of Melbourne open data road-segment dataset). Keeps each segment's ID, street, cross
 * streets and principal axis (start and end), rounded to 6 decimals (~0.1 m), for Home's
 * nearest-first order.
 *
 *   node scripts/build-road-axes.mjs <path to road-reference-segments.json>
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const src = process.argv[2];
if (!src) { console.error('usage: build-road-axes.mjs <road-reference-segments.json>'); process.exit(1); }
const bytes = readFileSync(src);
const segments = JSON.parse(bytes.toString('utf8'));
const r = (n) => Math.round(n * 1e6) / 1e6;
const out = {
  source: 'CivicMAPS Rebuild data/curated/city-of-melbourne/gis/road-reference-segments.json (City of Melbourne open data, road-segment)',
  sourceSha256: createHash('sha256').update(bytes).digest('hex'),
  council: 'com',
  segments: segments
    .filter((s) => s.axis?.start && s.axis?.end)
    .map((s) => [String(s.roadSegmentId), s.street, s.from ?? '', s.to ?? '', r(s.axis.start.lat), r(s.axis.start.lng), r(s.axis.end.lat), r(s.axis.end.lng)]),
};
mkdirSync('public/geo', { recursive: true });
writeFileSync('public/geo/com-road-axes.json', JSON.stringify(out));
console.log(`${out.segments.length} segments → public/geo/com-road-axes.json`);
