/**
 * Validate geometry files against the CivicMAPS geometry import contract and write a conflict
 * report (WS4 S0; D10, D17, D22). Offline: no database, no server, no network. Nothing is merged
 * or picked: where sources disagree, the report lists every source for a person to decide.
 *
 *   npm run geo:import -- --council copp --out out/geo-report \
 *     [--catalogue datasets/copp-road-segments-2026-12/copp-road-segments.csv] \
 *     [--com-axes public/geo/com-road-axes.json] [--tolerance-m 5] file.geojson …
 *
 * Writes <out>/report.json and <out>/report.md. Exits 0 when clean, 1 when anything needs review,
 * 2 on a usage error. The contract is in docs/LIVE-LOCATION.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseCsv } from '../src/lib/csv.ts';
import {
  axesToImport, buildReport, catalogueFromSegmentCsv, DEFAULT_TOLERANCE_M, findConflicts, reportMarkdown, validateGeometryImport,
  type CatalogueSegment, type ValidatedImport,
} from '../src/lib/geometryImport.ts';
import type { RoadAxisRow } from '../src/lib/segmentPosition.ts';

const usage = () => {
  console.error('Usage: npm run geo:import -- --council <code> --out <folder> [--catalogue <segments.csv>] [--com-axes <com-road-axes.json>] [--tolerance-m <m>] <file.geojson> …');
  process.exit(2);
};

const args = process.argv.slice(2);
const opts: Record<string, string> = {};
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i]!;
  if (a.startsWith('--')) {
    const v = args[++i];
    if (v === undefined) usage();
    opts[a.slice(2)] = v!;
  } else files.push(a);
}
const known = ['council', 'out', 'catalogue', 'com-axes', 'tolerance-m'];
const unknown = Object.keys(opts).filter((k) => !known.includes(k));
if (unknown.length) { console.error(`Unknown option(s): ${unknown.map((k) => `--${k}`).join(', ')}`); usage(); }
const council = opts.council;
const outDir = opts.out;
if (!council || !outDir || (!files.length && !opts['com-axes'])) usage();
const toleranceM = opts['tolerance-m'] === undefined ? DEFAULT_TOLERANCE_M : Number(opts['tolerance-m']);
if (!Number.isFinite(toleranceM) || toleranceM < 0) { console.error('--tolerance-m must be a number of metres'); process.exit(2); }

const imports: ValidatedImport[] = [];
for (const file of files) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    imports.push({ file: basename(file), meta: null, features: [], featureCount: 0, issues: [{ featureId: null, index: null, code: 'not-a-feature-collection', message: `Not readable JSON: ${(e as Error).message}` }] });
    continue;
  }
  imports.push(validateGeometryImport(parsed, basename(file), { council }));
}

if (opts['com-axes']) {
  // The bundled CoM road reference (straight axes, not street lines), for checks and tests.
  const axes = JSON.parse(readFileSync(opts['com-axes'], 'utf8')) as { source?: string; sourceSha256?: string; council?: string; segments: RoadAxisRow[] };
  const axesCouncil = axes.council ?? 'com';
  const name = `${axes.source ?? 'CoM road reference'}${axes.sourceSha256 ? ` (sha256 ${axes.sourceSha256.slice(0, 12)})` : ''}`;
  imports.push(validateGeometryImport(axesToImport(axes.segments, { kind: 'council-open-data', name: name.slice(0, 200) }, axesCouncil), basename(opts['com-axes']), { council }));
}

let catalogue: CatalogueSegment[] | undefined;
if (opts.catalogue) catalogue = catalogueFromSegmentCsv(parseCsv(readFileSync(opts.catalogue, 'utf8')), council);

const findings = findConflicts(imports, { toleranceM, catalogue });
const report = buildReport(imports, findings, { council, toleranceM, generatedAt: new Date().toISOString() });
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(outDir, 'report.md'), `${reportMarkdown(report)}\n`);

for (const f of report.files) console.log(`${f.file}: ${f.dataset ?? '?'} from ${f.sourceKind ?? '?'}, ${f.valid}/${f.features} valid`);
if (catalogue) console.log(`segment list: ${catalogue.length} segments`);
console.log(`${report.issues.length} invalid or rejected, ${report.conflicts.length} conflict(s), ${report.notices.length} notice(s) → ${join(outDir, 'report.md')}`);
process.exit(report.clean ? 0 : 1);
