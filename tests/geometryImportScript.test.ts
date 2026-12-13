/**
 * The offline geometry import (scripts/import-geometry.ts) end to end: synthetic CoPP fixtures
 * (tests/fixtures/geometry, not council data) and the bundled CoM road axes (D22).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GeometryReport } from '../src/lib/geometryImport';

const dir = mkdtempSync(join(tmpdir(), 'geo-import-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(out: string, ...args: string[]) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', './scripts/ts-resolve.mjs', 'scripts/import-geometry.ts', '--out', join(dir, out), ...args], { encoding: 'utf8' });
  const report = r.status === 2 ? null : (JSON.parse(readFileSync(join(dir, out, 'report.json'), 'utf8')) as GeometryReport);
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, report, md: report ? readFileSync(join(dir, out, 'report.md'), 'utf8') : '' };
}

const fixtures = ['owner-zones', 'gis-zones', 'open-data-lines', 'gis-lines'].map((f) => `tests/fixtures/geometry/${f}.geojson`);

describe('geo:import', () => {
  it('reports the synthetic fixtures: rejected features, conflicts and coverage, and exits 1', () => {
    const r = run('copp', '--council', 'copp', '--catalogue', 'datasets/copp-road-segments-2026-12/copp-road-segments.csv', ...fixtures);
    expect(r.status).toBe(1);
    const report = r.report!;
    expect(report.files.map((f) => [f.file, f.sourceKind, f.valid, f.features])).toEqual([
      ['owner-zones.geojson', 'owner-polygons', 3, 4],
      ['gis-zones.geojson', 'council-gis', 2, 2],
      ['open-data-lines.geojson', 'council-open-data', 2, 2],
      ['gis-lines.geojson', 'council-gis', 1, 1],
    ]);
    expect(report.issues.map((i) => [i.featureId, i.code])).toEqual([['owner-bad', 'ring-open']]);
    expect(report.conflicts.map((c) => [c.kind, c.key, c.refs.map((x) => x.featureId)])).toEqual([
      ['geometry-mismatch', 'copp-patrol-13', ['owner-13', 'gis-13']],
      ['geometry-mismatch', 'copp-rpa25-ashworth-street-from-bleakhouse-lane-to-philipson-street|both', ['open-ash', 'gis-ash']],
      // Only the GIS version of zone 13 (25 m wider) runs into zone 10.
      ['zone-overlap', 'copp-patrol-13 + copp-patrol-10', ['gis-13', 'owner-10', 'gis-10']],
    ]);
    expect(report.notices.filter((n) => n.kind === 'missing-geometry')).toHaveLength(321);
    expect(report.notices.filter((n) => n.kind === 'unknown-segment').map((n) => n.key)).toEqual(['copp-synthetic-not-in-list|both']);
    expect(r.md).toContain('Nothing was picked automatically.');
    expect(r.stdout).toContain('segment list: 322 segments');
  });

  it('is clean, and exits 0, when the sources agree', () => {
    const r = run('clean', '--council', 'copp', 'tests/fixtures/geometry/gis-lines.geojson');
    expect(r.status).toBe(0);
    expect(r.report!.clean).toBe(true);
  });

  it('rejects files for another council', () => {
    const r = run('other', '--council', 'com', 'tests/fixtures/geometry/gis-lines.geojson');
    expect(r.status).toBe(1);
    expect(r.report!.issues.map((i) => i.code)).toEqual(['council-mismatch']);
  });

  it('reads the bundled CoM road axes: all valid, unnamed lanes listed as notices (D28)', () => {
    const r = run('com', '--council', 'com', '--com-axes', 'public/geo/com-road-axes.json');
    const [file] = r.report!.files;
    expect(file).toMatchObject({ file: 'com-road-axes.json', dataset: 'segment-lines', sourceKind: 'council-open-data', features: 3974, valid: 3974 });
    expect(r.report!.issues).toEqual([]);
    expect(r.report!.conflicts).toEqual([]);
    expect(r.report!.notices.filter((n) => n.kind === 'unnamed-segment')).toHaveLength(740);
    expect(r.status).toBe(0);
  });

  it('explains its usage', () => {
    const r = run('usage', '--council', 'copp');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('Usage: npm run geo:import');
  });
});
