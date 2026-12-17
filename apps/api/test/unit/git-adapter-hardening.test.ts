import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter, type GitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  AUTHOR,
  BASE_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const BASIC_CREDENTIALS = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
const HARDENING_PREFIX =
  '-c core.hooksPath=/dev/null -c core.fsmonitor=false -c credential.helper= ';
const EXECUTABLE_MODE = 0o755;
const sandbox = useGitSandbox();

const cloneArgs = () => ({
  url: sandbox.remote(),
  branch: BASE_BRANCH,
  dir: sandbox.workDir(),
  token: TOKEN,
});

const FACTORY_BRANCH = 'factory/af-9';
const COMMIT_SHA = 'a'.repeat(40);

const editPatch = () =>
  sandbox.makePatch({
    edit: ({ dir }) => writeFile(join(dir, 'README.md'), 'HELLO\nworld\n'),
  });

// From a fresh clone to the push: the branch, the tree, the commit and the push of that commit.
const publishEdit = async ({ adapter }: { adapter: GitAdapter }) => {
  const dir = sandbox.workDir();
  const patch = await editPatch();

  await adapter.createBranch({ dir, branch: FACTORY_BRANCH });

  const tree = await adapter.applyPatch({ dir, patch });
  const parent = await adapter.headCommit({ dir });
  const commit = await adapter.createCommitFromTree({
    dir,
    tree,
    parents: [parent],
    message: 'AF-9: x',
    author: AUTHOR,
  });

  await adapter.pushCommit({ dir, commit, branch: FACTORY_BRANCH, token: TOKEN });

  return commit;
};

describe('createGitAdapter command lines', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('starts every invocation with the hooks, fsmonitor and credential helper switches', async () => {
    const logging = await sandbox.loggingGit();
    const adapter = createGitAdapter({ gitBinary: logging.binary });

    await adapter.cloneBranch(cloneArgs());
    await publishEdit({ adapter });

    const calls = await logging.calls();

    expect(calls.length).toBeGreaterThanOrEqual(6);
    expect(calls.every((call) => call.startsWith(HARDENING_PREFIX))).toBe(true);
  });

  it('puts neither the token nor the auth header on any command line', async () => {
    const logging = await sandbox.loggingGit();
    const adapter = createGitAdapter({ gitBinary: logging.binary });

    await adapter.cloneBranch(cloneArgs());
    await publishEdit({ adapter });

    const calls = await logging.calls();

    expect(calls.filter((call) => / (clone|push) /.test(call))).toHaveLength(2);
    expect(calls.filter((call) => call.includes(TOKEN))).toEqual([]);
    expect(calls.filter((call) => call.includes(BASIC_CREDENTIALS))).toEqual([]);
    expect(calls.filter((call) => /extraheader|authorization/i.test(call))).toEqual([]);
  });

  it('never writes the token or the header into .git/config, and keeps the remote url clean', async () => {
    const adapter = createGitAdapter();

    await adapter.cloneBranch(cloneArgs());
    await adapter.pushCommit({
      dir: sandbox.workDir(),
      commit: await adapter.headCommit({ dir: sandbox.workDir() }),
      branch: BASE_BRANCH,
      token: TOKEN,
    });

    const config = await readFile(join(sandbox.workDir(), '.git', 'config'), 'utf8');

    expect(config).toContain(`url = ${sandbox.remote()}`);
    expect(config).not.toMatch(/extraheader/i);
    expect(config).not.toMatch(/authorization/i);
    expect(config).not.toContain(TOKEN);
    expect(config).not.toContain(BASIC_CREDENTIALS);
    expect(config).not.toContain('hooksPath');
  });

  it('runs no repository hook while branching, committing or pushing', async () => {
    const adapter = createGitAdapter();
    const marker = join(sandbox.root(), 'hook-ran');

    await adapter.cloneBranch(cloneArgs());

    for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'post-checkout', 'pre-push']) {
      const path = join(sandbox.workDir(), '.git', 'hooks', hook);

      await writeFile(path, `#!/bin/sh\ntouch '${marker}'\n`);
      await chmod(path, EXECUTABLE_MODE);
    }

    const commit = await publishEdit({ adapter });

    await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(git({ cwd: sandbox.workDir(), args: ['log', '-1', '--format=%s', commit] }).trim()).toBe(
      'AF-9: x',
    );
  });
});

describe('createGitAdapter failures', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('names the subcommand and exit status only, never the token, argv or git stderr', async () => {
    const adapter = createGitAdapter();
    let thrown: unknown;

    try {
      await adapter.cloneBranch({ ...cloneArgs(), url: join(sandbox.root(), 'missing.git') });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);

    const { message, cause } = thrown as Error;

    expect(message).toBe('git clone failed: exit status 128');
    expect(cause).toBeUndefined();
    expect(JSON.stringify(thrown)).not.toContain(TOKEN);
    expect(message).not.toContain(BASIC_CREDENTIALS);
    expect(message).not.toContain('missing.git');
  });

  it('reports a missing git binary by its error code, without the arguments', async () => {
    const adapter = createGitAdapter({ gitBinary: join(sandbox.root(), 'no-such-git') });

    await expect(adapter.cloneBranch(cloneArgs())).rejects.toThrow('git clone failed: ENOENT');
  });

  it.each([['-bad'], ['+force'], ['a:b'], [''], ['has space'], ['--upload-pack=x']])(
    'refuses the branch name %j before running git',
    async (branch) => {
      const logging = await sandbox.loggingGit();
      const adapter = createGitAdapter({ gitBinary: logging.binary });

      await expect(adapter.cloneBranch({ ...cloneArgs(), branch })).rejects.toThrow(
        'The branch name is not valid',
      );
      await expect(adapter.createBranch({ dir: sandbox.workDir(), branch })).rejects.toThrow(
        'The branch name is not valid',
      );
      await expect(
        adapter.pushCommit({ dir: sandbox.workDir(), commit: COMMIT_SHA, branch, token: TOKEN }),
      ).rejects.toThrow('The branch name is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );

  it.each([[''], ['two words'], ['line\nbreak'], ['tab\there']])(
    'refuses the token %j before running git, without quoting it',
    async (token) => {
      const logging = await sandbox.loggingGit();
      const adapter = createGitAdapter({ gitBinary: logging.binary });

      await expect(adapter.cloneBranch({ ...cloneArgs(), token })).rejects.toThrow(
        'The GitHub token is not a plain token',
      );

      expect(await logging.calls()).toEqual([]);
    },
  );
});
