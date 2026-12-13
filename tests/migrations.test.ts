/**
 * Migration ids are what `schema_migrations` records: an applied id must never change, or the
 * script runs again. The two 005 scripts predate this rule and keep their ids; every later
 * migration takes its own number (docs/BACKEND.md, Migrations).
 */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIGRATION_IDS } from '../server/db';

/** Applied before the rule; their ids are fixed. Order: paid_session_place, then portable_boundaries. */
const SHARED_005 = ['005_paid_session_place', '005_portable_boundaries'];

describe('server migrations', () => {
  const files = readdirSync(new URL('../server/migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();

  it('every script is registered once, by its file name', () => {
    expect(new Set(MIGRATION_IDS).size).toBe(MIGRATION_IDS.length);
    expect([...MIGRATION_IDS].sort()).toEqual(files);
  });

  it('run in file-name order, with the two 005 scripts in their established order', () => {
    expect(MIGRATION_IDS).toEqual(files);
    expect(MIGRATION_IDS.filter((id) => id.startsWith('005_'))).toEqual(SHARED_005);
  });

  it('every number except 005 is used once', () => {
    const numbers = MIGRATION_IDS.map((id) => id.slice(0, 3));
    for (const n of new Set(numbers)) expect(numbers.filter((x) => x === n).length, n).toBe(n === '005' ? 2 : 1);
    for (const id of MIGRATION_IDS) expect(id).toMatch(/^\d{3}_[a-z0-9_]+$/);
  });

  it('keeps the four ids the CivicMaps embedded backend shares (CivicMaps-rebuild baa741b)', () => {
    expect(MIGRATION_IDS.slice(0, 4)).toEqual(['001_init', '002_safety', '003_rejected', '004_hit_responder']);
  });
});
