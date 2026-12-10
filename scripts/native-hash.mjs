#!/usr/bin/env node
/**
 * Fingerprint of the Android app's native layer (owner 10/12/2026, in-app updates). A live web
 * update is offered only to an APK built with the same fingerprint, so a web bundle never calls
 * native code that the installed APK does not have.
 *
 * Inputs: every git-tracked file under android/ (the web copy in assets/public is not tracked),
 * capacitor.config.ts, and the installed versions of the Capacitor and Capgo packages (native code
 * ships inside them). Prints the SHA-256 in hex.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function nativeHash(root = process.cwd()) {
  const h = createHash('sha256');
  const files = execFileSync('git', ['ls-files', '-z', 'android', 'capacitor.config.ts'], { cwd: root })
    .toString('utf8').split('\0').filter((f) => f && !f.startsWith('android/app/src/main/assets/public/')).sort();
  for (const f of files) {
    h.update(`${f}\0`);
    h.update(readFileSync(resolve(root, f)));
    h.update('\0');
  }
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
  const natives = Object.entries(lock.packages ?? {})
    .filter(([path]) => /^node_modules\/@(capacitor|capgo)\/[^/]+$/.test(path))
    .map(([path, p]) => `${path.slice('node_modules/'.length)}@${p.version}`)
    .sort();
  h.update(natives.join('\n'));
  return h.digest('hex');
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(nativeHash());
