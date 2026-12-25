#!/usr/bin/env node
/**
 * Fingerprint of the Android app's native layer (owner 10/12/2026, in-app updates). A live web
 * update is offered only to an APK built with the same fingerprint, so a web bundle never calls
 * native code that the installed APK does not have.
 *
 * Inputs: every git-tracked file under android/ (the web copy in assets/public is not tracked),
 * capacitor.config.ts, and the installed versions of the Capacitor and Capgo packages (native code
 * ships inside them). Prints the SHA-256 in hex.
 *
 * The app's versionName is a release label, not native code: every release changes it, and it must
 * not turn a web-only release into an APK. It is always read as LABEL, the one in the 1.9.1 APK, so
 * handsets on 1.9.1 keep their fingerprint. Do not change LABEL: that alone would need a new APK.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const GRADLE = 'android/app/build.gradle';
const LABEL = '1.9.1';

/** build.gradle with its one versionName read as LABEL. */
function withoutLabel(text) {
  const line = /^([ \t]*versionName ")[^"\n]*(")/gm;
  if ((text.match(line) ?? []).length !== 1) throw new Error(`${GRADLE}: expected one versionName "x.y.z" line`);
  return text.replace(line, (_, before, after) => before + LABEL + after);
}

export function nativeHash(root = process.cwd()) {
  const h = createHash('sha256');
  const files = execFileSync('git', ['ls-files', '-z', 'android', 'capacitor.config.ts'], { cwd: root })
    .toString('utf8').split('\0').filter((f) => f && !f.startsWith('android/app/src/main/assets/public/')).sort();
  for (const f of files) {
    h.update(`${f}\0`);
    const content = readFileSync(resolve(root, f));
    h.update(f === GRADLE ? withoutLabel(content.toString('utf8')) : content);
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
