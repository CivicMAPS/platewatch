import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [sourceDir, option] = process.argv.slice(2);
assert.ok(sourceDir && (!option || option === '--check'), 'Usage: node scripts/import-melbourne-data.mjs <CivicMaps-rebuild checkout> [--check]');
const root = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(sourceDir);
const readJson = (path) => JSON.parse(readFileSync(join(source, path), 'utf8'));
const catalogue = readJson('data/catalog/city-of-melbourne/road-segments.json');
const directory = dirname(catalogue.roadDirectory);
const manifest = readJson(catalogue.roadDirectory);
const bayLinks = readJson(catalogue.bayPlateToSegment).links;
const unassigned = readJson(join(directory, 'unassigned-addresses.json'));
const rejected = new Set(unassigned.addresses.map(({ gisid }) => String(gisid)));
const parkingZones = new Map();
for (const { fields } of readJson(catalogue.parkingAreaToSegment)) {
  const id = Number(fields.segment_id);
  const zones = parkingZones.get(id) ?? new Set();
  zones.add(String(fields.parkingzone));
  parkingZones.set(id, zones);
}

const segments = new Map();
for (const { file } of manifest.suburbModules) {
  const module = readFileSync(join(source, directory, file), 'utf8');
  // These modules are upstream generated JSON literals with a TypeScript declaration.
  const { segments: rows } = JSON.parse(module.slice(module.indexOf(' = ') + 3).trim().replace(/;$/, ''));
  for (const road of rows) segments.set(road.roadSegmentId, road);
}
assert.equal(segments.size, manifest.counts.roadSegments);

const sourceName = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
const addressKey = (street, number) => JSON.stringify([sourceName(street), number]);
const idsByAddress = new Map();
const kerbs = new Map();
for (const link of bayLinks) {
  const id = Number(link.roadSegmentId);
  assert.ok(segments.has(id), `Unknown kerbside road segment ${id}`);
  const sides = kerbs.get(id) ?? new Map();
  const existing = sides.get(link.side) ?? [];
  sides.set(link.side, [...existing, link]);
  kerbs.set(id, sides);
}

const lists = [];
const sortedRoads = [...segments.values()].sort((a, b) => a.roadSegmentId - b.roadSegmentId);
const capturedAt = Date.parse(`${manifest.generatedOn}T00:00:00Z`);
for (const road of sortedRoads) {
  if (!road.street) continue;
  const { roadSegmentId, street, from, to, addressSuburbs, suburbs, addresses } = road;
  for (const { labels } of addresses) {
    for (const label of labels) {
      const key = addressKey(street, label);
      // A repeated street and label can belong to more than one council segment.
      if (!idsByAddress.has(key)) idsByAddress.set(key, roadSegmentId);
      else if (idsByAddress.get(key) !== roadSegmentId) idsByAddress.set(key, null);
    }
  }
  const displayId = `com-${roadSegmentId}`;
  const suburb = addressSuburbs.find((value) => suburbs.includes(value)) ?? suburbs[0] ?? '';
  const sourceZones = [...(parkingZones.get(roadSegmentId) ?? [])].sort();
  for (const [side, links] of kerbs.get(roadSegmentId) ?? [['both', []]]) {
    const bays = [...new Set(links.map((link) => Number(link.bayNumber)))].sort((a, b) => a - b);
    const bayPlates = [...new Set(links.flatMap((link) => link.bayPlate ? [link.bayPlate] : []))].sort();
    lists.push({
      id: `${displayId}-${side}`,
      externalId: `${displayId}:${side}:all`,
      displayId,
      roadSegmentId: String(roadSegmentId),
      type: 'timed',
      name: [street, [from, to].filter(Boolean).join(' to '), side === 'both' ? '' : side].filter(Boolean).join(' · '),
      notes: '',
      createdAt: capturedAt,
      updatedAt: capturedAt,
      source: { origin: 'system', importedFrom: 'CivicMAPS City of Melbourne' },
      areaState: 'VIC',
      segment: { street, fromStreet: from ?? '', toStreet: to ?? '', side, suburb },
      ...(bays.length ? { bays } : {}),
      roadReference: { bayPlates, parkingZones: sourceZones },
      restrictions: [],
      allowListIds: [],
    });
  }
}
assert.equal(new Set(lists.map((list) => list.id)).size, lists.length);
assert.equal(new Set(lists.map((list) => list.roadSegmentId)).size, manifest.counts.namedRoadSegments);

const streetNames = [];
const streetIndices = new Map();
const cells = new Map();
let carriedAddressRecords = 0;
const rows = readFileSync(join(source, directory, 'source-data/street-addresses.jsonl'), 'utf8').trim().split('\n');
assert.equal(rows.length, manifest.counts.sourceAddressRecords);
for (const line of rows) {
  const row = JSON.parse(line);
  if (rejected.has(String(row.gisid))) continue;
  const street = row.str_name?.trim();
  const label = String(row.street_no ?? '').trim();
  // Missing labels and ranges without an exact match are never interpolated.
  if (!street || !label) continue;
  const lat = Math.round(Number(row.geo_point_2d?.lat ?? row.latitude) * 1e6);
  const lng = Math.round(Number(row.geo_point_2d?.lon ?? row.longitude) * 1e6);
  assert.ok(lat > -38e6 && lat < -37e6 && lng > 144e6 && lng < 146e6, `Invalid Melbourne address: ${row.gisid}`);
  if (!streetIndices.has(street)) {
    streetIndices.set(street, streetNames.length);
    streetNames.push(street);
  }
  const id = idsByAddress.get(addressKey(street, label)) ?? null;
  const cell = `${Math.floor(lat / 1000)}:${Math.floor(lng / 1000)}`;
  const points = cells.get(cell) ?? [];
  points.push([streetIndices.get(street), label, lat, lng, id]);
  cells.set(cell, points);
  carriedAddressRecords++;
}

function jsonFiles(path) {
  return readdirSync(join(source, path), { withFileTypes: true }).flatMap((entry) => {
    const file = join(path, entry.name);
    return entry.isDirectory() ? jsonFiles(file) : entry.name.endsWith('.json') ? [file] : [];
  }).sort();
}

const preview = catalogue.previewSupplement;
const historicalFiles = new Set([...catalogue.kerbsideDocuments, catalogue.fieldSurvey,
  ...jsonFiles(join(preview, 'data/road-segments')), ...jsonFiles(join(preview, 'data/parking-area-zones')),
  join(preview, 'data/CoM-area-assets.json'), join(preview, 'data/com_road_dataset.json')]);
const reference = {
  municipality: catalogue.jurisdiction,
  sourceRevisions: catalogue.sourceRevisions,
  counts: { ...manifest.counts, carriedAddressRecords, systemLists: lists.length, bayLinks: bayLinks.length },
  // Full source polygons and metadata stay in the pinned CivicMaps-rebuild collection.
  roads: sortedRoads.map(({ roadSegmentId, street, from, to, suburbs, axis, segmentType }) =>
    ({ roadSegmentId, street, from, to, suburbs, axis, segmentType })),
  bayLinks,
  unassignedAddresses: unassigned,
  officialParkingZoneLinks: readJson(catalogue.parkingAreaToSegment),
  historicalDocuments: Object.fromEntries([...historicalFiles].sort().map((path) => [path, readJson(path)])),
};

const listRows = lists.map((row) => JSON.stringify(row)).join(',\n');
const cellRows = [...cells.entries()].map(([key, points]) => `${JSON.stringify(key)}:${JSON.stringify(points)}`).join(',\n');
const assets = {
  'public/melbourne/system-lists.json': `{"schema":"platewatch.melbourne_system_lists.v1","lists":[\n${listRows}\n]}\n`,
  'public/melbourne/address-index.json': `{"streets":${JSON.stringify(streetNames)},"cells":{\n${cellRows}\n}}\n`,
  'datasets/city-of-melbourne/reference.json': `{"municipality":${JSON.stringify(reference.municipality)},"sourceRevisions":${JSON.stringify(reference.sourceRevisions)},"counts":${JSON.stringify(reference.counts)},"roads":[\n${reference.roads.map((road) => JSON.stringify(road)).join(',\n')}\n],"bayLinks":${JSON.stringify(reference.bayLinks)},"unassignedAddresses":${JSON.stringify(reference.unassignedAddresses)},"officialParkingZoneLinks":${JSON.stringify(reference.officialParkingZoneLinks)},"historicalDocuments":${JSON.stringify(reference.historicalDocuments)}}\n`,
};
for (const [path, data] of Object.entries(assets)) {
  const output = join(root, path);
  if (option === '--check') assert.equal(readFileSync(output, 'utf8'), data, `${relative(root, output)} is out of date`);
  else {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, data);
  }
}
console.log(`${lists.length} system lists, ${carriedAddressRecords} address points, ${bayLinks.length} bay links from ${catalogue.jurisdiction}.`);
