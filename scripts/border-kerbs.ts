/**
 * WS7: write the republish file for a boundary street's kerbs (Armstrong St, CoPP). Reads the
 * council's lists as exported from the server (PlateWatch backups; kerbs and permit lists may be
 * in different files) and writes only the street's kerbs, each with its ID, external ID and own
 * area kept, its other accepted areas added and the four permit lists linked. The owner checks
 * and publishes the file. Council data: keep the files out of the repository.
 *
 *   npm run border:kerbs -- out/armstrong-street.backup.json lists.backup.json [more.backup.json] [--expect 17]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { BACKUP_SCHEMA, BACKUP_VERSION, parseBackup } from '../src/lib/backup.ts';
import { ARMSTRONG_STREET, borderStreetKerbs } from '../src/lib/borderKerbs.ts';
import type { PlateList } from '../src/lib/types.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--expect');
const expect = at >= 0 ? Number(args.splice(at, 2)[1]) : 17;
const [output, ...inputs] = args;
if (!output || !inputs.length || !Number.isInteger(expect)) {
  console.error('Usage: npm run border:kerbs -- <output.json> <lists.backup.json> [more.backup.json] [--expect 17]');
  process.exit(2);
}
const byId = new Map<string, PlateList>();
for (const f of inputs) for (const l of parseBackup(readFileSync(f, 'utf8')).lists) byId.set(l.id, l);
const r = borderStreetKerbs([...byId.values()], ARMSTRONG_STREET);
for (const p of r.problems) console.error(`✗ ${p}`);
if (r.kerbs.length !== expect) console.error(`✗ ${r.kerbs.length} kerbs on ${ARMSTRONG_STREET.street}, expected ${expect}.`);
if (r.problems.length || r.kerbs.length !== expect) process.exit(1);
const file = JSON.stringify({ schema: BACKUP_SCHEMA, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), appVersion: 'border-kerbs', includesScans: false, lists: r.kerbs, observations: [], includesDismissed: false, scans: [] }, null, 2) + '\n';
// The file must restore as written: same kerbs, same IDs, nothing added.
const back = parseBackup(file).lists;
if (back.length !== r.kerbs.length || back.some((l, i) => l.id !== r.kerbs[i]!.id || (l.type === 'timed' && l.acceptedAreas?.join() !== r.kerbs[i]!.acceptedAreas?.join()))) {
  console.error('✗ The file does not restore as written.');
  process.exit(1);
}
writeFileSync(output, file);
console.log(`${r.kerbs.length} kerbs on ${ARMSTRONG_STREET.street} → ${output}`);
for (const l of r.linked) console.log(`  linked ${l.name} (${l.id})`);
for (const k of r.kerbs) console.log(`  ${k.displayId ?? k.externalId ?? k.id}: RPA ${k.rpa} + ${k.acceptedAreas!.join(', ')}`);
