import { describe, expect, it } from 'vitest';
import { appBuild } from '../scripts/build-info.mjs';

const noGit = () => {
  throw new Error('no git');
};

describe('build info (WS6: report the branch as well as the commit)', () => {
  it('a pull_request build stamps the pushed head commit and branch, not the merge commit', () => {
    const b = appBuild(
      {
        GITHUB_SHA: '018d404aaaaaaa', // synthetic refs/pull/N/merge commit
        PLATEWATCH_BUILD_SHA: '48c86eebbbbbbb',
        PLATEWATCH_BUILD_BRANCH: 'claude/ws6-field-test',
        GITHUB_HEAD_REF: 'claude/ws6-field-test',
        GITHUB_RUN_NUMBER: '201',
      },
      noGit,
    );
    expect(b).toEqual({ commit: '48c86ee', branch: 'claude/ws6-field-test', number: 201 });
  });

  it('a push build falls back to GITHUB_SHA and GITHUB_REF_NAME', () => {
    expect(appBuild({ GITHUB_SHA: 'abcdef123', GITHUB_REF_NAME: 'main', GITHUB_RUN_NUMBER: '7' }, noGit)).toEqual({
      commit: 'abcdef1',
      branch: 'main',
      number: 7,
    });
  });

  it('a local build reads git, and says "local" without it', () => {
    const git = (args: string) => (args === 'rev-parse HEAD' ? '1234567890' : 'feature/x');
    expect(appBuild({}, git)).toEqual({ commit: '1234567', branch: 'feature/x', number: null });
    expect(appBuild({}, (a: string) => (a === 'rev-parse HEAD' ? '1234567890' : 'HEAD')).branch).toBe('detached');
    expect(appBuild({}, noGit)).toEqual({ commit: 'local', branch: 'local', number: null });
  });
});
