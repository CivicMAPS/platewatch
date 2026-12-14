#!/usr/bin/env node
/**
 * Writes latest.json for a release (docs/ANDROID-RELEASES.md), read by server/releases.ts.
 *
 * Every release publishes its web bundle. Its APK goes into the manifest only when the native layer
 * changed since the previous release (or there was none): a web-only fix then reaches handsets as a
 * live update, not as an "Install update" prompt, and the previous APK stays the one offered.
 *
 * Usage: node scripts/release-manifest.mjs <previous latest.json or -> <release.json>
 * release.json: { commit, publishedAt, apk: {...}, web: {...} } as in the manifest.
 */
import { readFileSync } from 'node:fs';

/**
 * @param {any} prev the published latest.json, or null
 * @param {{ commit: string, publishedAt: string, apk: any, web: any }} next this release
 */
export function nextManifest(prev, next) {
  if (prev !== null && (!prev?.apk || !prev?.web?.nativeHash || !Number.isSafeInteger(prev.web.build))) {
    throw new Error('Invalid previous manifest');
  }
  if (prev && next.web.build <= prev.web.build) throw new Error('Release build must increase');
  const nativeChanged = !prev?.apk || !prev?.web || prev.web.nativeHash !== next.web.nativeHash;
  return {
    schema: 1,
    publishedAt: next.publishedAt,
    commit: next.commit,
    apk: nativeChanged ? next.apk : prev.apk,
    web: next.web,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [prevPath, nextPath] = process.argv.slice(2);
  let prev = null;
  if (prevPath && prevPath !== '-') {
    prev = JSON.parse(readFileSync(prevPath, 'utf8'));
    if (!prev) throw new Error('Missing previous manifest');
  }
  console.log(JSON.stringify(nextManifest(prev, JSON.parse(readFileSync(nextPath, 'utf8'))), null, 2));
}
