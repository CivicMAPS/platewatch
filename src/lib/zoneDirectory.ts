import type { ZoneFeature } from './geometryImport';

export interface ZoneDetail {
  zoneId: string;
  colour: string;
  boundaries: { compass: string; street: string; between: string; included: boolean }[];
  streets: string[];
  lanes: string[];
}

const label = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 200;
const labels = (v: unknown) => Array.isArray(v) && v.every(label);

/** Only accept a complete companion file tied to the validated polygon release. */
export function zoneDirectory(data: unknown, council: string, source: string, zones: ZoneFeature[]) {
  const empty = new Map<string, ZoneDetail>();
  if (!data || typeof data !== 'object' || !source) return empty;
  const file = data as Record<string, unknown>;
  if (file.version !== 1 || file.council !== council || file.source !== source || !Array.isArray(file.zones)) return empty;
  const ids = new Set(zones.map(z => z.properties.zoneId));
  const result = new Map<string, ZoneDetail>();
  for (const item of file.zones as ZoneDetail[]) {
    if (!item || !ids.has(item.zoneId) || result.has(item.zoneId) || !label(item.colour) ||
        !/^#[0-9a-f]{6}$/i.test(item.colour) || !labels(item.streets) || !labels(item.lanes) ||
        !Array.isArray(item.boundaries) || !item.boundaries.every(b => b && label(b.compass) && label(b.street)
          && label(b.between) && typeof b.included === 'boolean')) return empty;
    result.set(item.zoneId, item);
  }
  return result;
}
