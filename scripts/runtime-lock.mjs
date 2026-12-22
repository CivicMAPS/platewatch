#!/usr/bin/env node
/**
 * Review R5 (22/12/2026): the server image's runtime dependencies, locked to the exact tree the
 * repository's package-lock.json installs (the one CI tests). Writes server/runtime-package-lock.json
 * from package-lock.json, taking the packages server/runtime-package.json needs, with their
 * dependencies, as npm resolves them. `--check` fails if the committed file is not what it would write.
 *
 *   node scripts/runtime-lock.mjs          write it
 *   node scripts/runtime-lock.mjs --check  check it (CI, tests/runtimeLock.test.ts)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'server', 'runtime-package-lock.json');

export function runtimeLock(rootLock, runtimePkg) {
  const all = rootLock.packages;
  const keep = new Map();
  /** Where npm finds `name` from the package at `from`: its own node_modules, then each parent's. */
  const resolve = (from, name) => {
    for (let dir = from; ; ) {
      const at = `${dir ? `${dir}/` : ''}node_modules/${name}`;
      if (all[at]) return at;
      if (!dir) return null;
      const i = dir.lastIndexOf('/node_modules/');
      dir = i < 0 ? '' : dir.slice(0, i);
    }
  };
  const visit = (from, deps, optional) => {
    for (const name of Object.keys(deps ?? {})) {
      const at = resolve(from, name);
      if (!at) { if (optional) continue; throw new Error(`${name} (needed by ${from || 'the runtime package'}) is not in package-lock.json`); }
      if (keep.has(at)) continue;
      const p = all[at];
      keep.set(at, p);
      visit(at, p.dependencies, false);
      visit(at, p.optionalDependencies, true);
      const peers = Object.fromEntries(Object.entries(p.peerDependencies ?? {}).filter(([n]) => !p.peerDependenciesMeta?.[n]?.optional));
      visit(at, peers, false);
    }
  };
  for (const [name, want] of Object.entries(runtimePkg.dependencies)) {
    const at = `node_modules/${name}`;
    if (all[at]?.version !== want) throw new Error(`${name}: server/runtime-package.json has ${want}, package-lock.json ${all[at]?.version ?? 'none'}`);
  }
  visit('', runtimePkg.dependencies, false);
  const packages = { '': { name: runtimePkg.name, dependencies: runtimePkg.dependencies } };
  for (const at of [...keep.keys()].sort()) {
    const { dev: _d, devOptional: _o, peer: _p, ...entry } = keep.get(at);
    packages[at] = entry;
  }
  return { name: runtimePkg.name, lockfileVersion: 3, requires: true, packages };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const want = `${JSON.stringify(runtimeLock(JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')), JSON.parse(readFileSync(join(root, 'server', 'runtime-package.json'), 'utf8'))), null, 2)}\n`;
  if (process.argv.includes('--check')) {
    let have = '';
    try { have = readFileSync(OUT, 'utf8'); } catch { /* missing */ }
    if (have !== want) { console.error('server/runtime-package-lock.json is out of date: run node scripts/runtime-lock.mjs'); process.exit(1); }
    console.log('server/runtime-package-lock.json matches package-lock.json');
  } else {
    writeFileSync(OUT, want);
    console.log(`wrote server/runtime-package-lock.json (${Object.keys(JSON.parse(want).packages).length - 1} packages)`);
  }
}
