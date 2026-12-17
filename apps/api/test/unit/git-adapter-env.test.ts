import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  AUTHOR,
  BASE_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const EXECUTABLE_MODE = 0o755;
const INHERITED = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'];
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

afterEach(() => {
  vi.unstubAllEnvs();
});

const cloneArgs = () => ({
  url: sandbox.remote(),
  branch: BASE_BRANCH,
  dir: sandbox.workDir(),
  token: TOKEN,
});

// A second clone with a commit of its own, so a git that wrongly works in it gives itself away.
const decoyRepository = async () => {
  const decoy = join(sandbox.root(), 'decoy');

  git({ cwd: sandbox.root(), args: ['clone', '--quiet', sandbox.remote(), decoy] });
  await writeFile(join(decoy, 'decoy.txt'), 'decoy\n');
  git({ cwd: decoy, args: ['add', '-A'] });
  git({ cwd: decoy, args: ['commit', '--quiet', '-m', 'decoy commit'] });

  return decoy;
};

describe(
  'createGitAdapter against the developer environment',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('ignores a global url.insteadOf, so clone and push still go to the url it was given', async () => {
      const home = join(sandbox.root(), 'home');

      await mkdir(home);
      await writeFile(
        join(home, '.gitconfig'),
        `[url "${join(sandbox.root(), 'redirected.git')}"]\n\tinsteadOf = ${sandbox.remote()}\n`,
      );
      vi.stubEnv('HOME', home);
      vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));

      await adapter.cloneBranch(cloneArgs());
      await adapter.createBranch({ dir: sandbox.workDir(), branch: 'factory/af-9' });
      await adapter.pushCommit({
        dir: sandbox.workDir(),
        commit: await adapter.headCommit({ dir: sandbox.workDir() }),
        branch: 'factory/af-9',
        token: TOKEN,
      });
      vi.unstubAllEnvs();

      expect(git({ cwd: sandbox.remote(), args: ['branch', '--list', 'factory/af-9'] })).toContain(
        'factory/af-9',
      );
    });

    it('ignores a GIT_CONFIG_GLOBAL that the worker was started with', async () => {
      const config = join(sandbox.root(), 'elsewhere.gitconfig');

      await writeFile(
        config,
        `[url "${join(sandbox.root(), 'redirected.git')}"]\n\tinsteadOf = ${sandbox.remote()}\n`,
      );
      vi.stubEnv('GIT_CONFIG_GLOBAL', config);

      await adapter.cloneBranch(cloneArgs());
      vi.unstubAllEnvs();

      expect(git({ cwd: sandbox.workDir(), args: ['remote', 'get-url', 'origin'] }).trim()).toBe(
        sandbox.remote(),
      );
    });

    it('works in the repository it is given, not in the one GIT_DIR, GIT_WORK_TREE and GIT_INDEX_FILE name', async () => {
      await adapter.cloneBranch(cloneArgs());

      const decoy = await decoyRepository();
      const decoyHead = git({ cwd: decoy, args: ['rev-parse', 'HEAD'] }).trim();
      const ownHead = git({ cwd: sandbox.workDir(), args: ['rev-parse', 'HEAD'] }).trim();
      const patch = await sandbox.makePatch({
        edit: ({ dir }) => writeFile(join(dir, 'README.md'), 'HELLO\nworld\n'),
      });

      vi.stubEnv('GIT_DIR', join(decoy, '.git'));
      vi.stubEnv('GIT_WORK_TREE', decoy);
      vi.stubEnv('GIT_INDEX_FILE', join(decoy, '.git', 'index'));

      const head = await adapter.headCommit({ dir: sandbox.workDir() });
      const tree = await adapter.applyPatch({ dir: sandbox.workDir(), patch });
      const commit = await adapter.createCommitFromTree({
        dir: sandbox.workDir(),
        tree,
        parents: [head],
        message: 'AF-9: x',
        author: AUTHOR,
      });
      const changed = await adapter.changedPaths({
        dir: sandbox.workDir(),
        base: ownHead,
        head: commit,
      });

      vi.unstubAllEnvs();

      expect(head).toBe(ownHead);
      expect(changed).toEqual(['README.md']);
      expect(git({ cwd: decoy, args: ['rev-parse', 'HEAD'] }).trim()).toBe(decoyHead);
      expect(git({ cwd: decoy, args: ['status', '--porcelain'] })).toBe('');
      expect(
        git({ cwd: sandbox.workDir(), args: ['log', '-1', '--format=%s', commit] }).trim(),
      ).toBe('AF-9: x');
    });

    // The value git sees, not its effect: a wrapper that records its environment before it execs git.
    it('gives every git it runs GIT_CONFIG_GLOBAL=/dev/null and none of the repository variables', async () => {
      const wrapper = join(sandbox.root(), 'env-git.sh');
      const seen = join(sandbox.root(), 'env-seen.log');
      const report = INHERITED.map((name) => `"${name}=\${${name}-unset}"`).join(' ');

      await writeFile(
        wrapper,
        `#!/bin/sh\nprintf '%s\\n' "GIT_CONFIG_GLOBAL=$GIT_CONFIG_GLOBAL" "GIT_CONFIG_NOSYSTEM=$GIT_CONFIG_NOSYSTEM" ${report} >> '${seen}'\nexec git "$@"\n`,
      );
      await chmod(wrapper, EXECUTABLE_MODE);
      INHERITED.forEach((name) => vi.stubEnv(name, '/nonexistent'));
      vi.stubEnv('GIT_CONFIG_GLOBAL', '/nonexistent.gitconfig');

      const wrapped = createGitAdapter({ gitBinary: wrapper });

      await wrapped.cloneBranch(cloneArgs());
      vi.unstubAllEnvs();

      const lines = (await readFile(seen, 'utf8')).split('\n').filter(Boolean);

      expect(lines.length).toBeGreaterThan(0);
      expect(new Set(lines)).toEqual(
        new Set([
          'GIT_CONFIG_GLOBAL=/dev/null',
          'GIT_CONFIG_NOSYSTEM=1',
          'GIT_DIR=unset',
          'GIT_WORK_TREE=unset',
          'GIT_INDEX_FILE=unset',
        ]),
      );
    });
  },
);
