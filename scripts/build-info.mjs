// @ts-check
/**
 * Commit, branch and CI run of a build, for the diagnostics export (WS6, 8 Dec 2026: the tested
 * APK reported commit 018d404, which is on no branch — a pull_request build stamps GitHub's
 * synthetic merge commit. CI now checks out and stamps the pushed head commit; see
 * .github/workflows/android-apk.yml).
 *
 * Order: PLATEWATCH_BUILD_SHA / PLATEWATCH_BUILD_BRANCH (set by CI), then GITHUB_SHA and
 * GITHUB_HEAD_REF / GITHUB_REF_NAME, then the local git checkout, then "local".
 *
 * @param {Record<string, string | undefined>} env
 * @param {(args: string) => string} git runs `git <args>` and returns its trimmed output (throws on failure)
 * @returns {{ commit: string; branch: string; number: number | null }}
 */
export function appBuild(env, git) {
  const tryGit = (/** @type {string} */ args) => {
    try {
      return git(args);
    } catch {
      return '';
    }
  };
  const commit = (env.PLATEWATCH_BUILD_SHA || env.GITHUB_SHA || tryGit('rev-parse HEAD') || 'local').slice(0, 7);
  let branch = env.PLATEWATCH_BUILD_BRANCH || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || '';
  if (!branch) {
    branch = tryGit('rev-parse --abbrev-ref HEAD');
    if (branch === 'HEAD') branch = 'detached';
  }
  const run = Number(env.GITHUB_RUN_NUMBER);
  return { commit, branch: branch || 'local', number: Number.isFinite(run) && run > 0 ? run : null };
}
