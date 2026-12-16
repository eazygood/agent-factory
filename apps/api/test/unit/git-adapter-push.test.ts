import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  AUTHOR,
  BASE_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';
import { envLoggingGit } from '../support/env-logging-git.ts';
import { commitsInBaseClone } from '../support/git-commit-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const BASIC_CREDENTIALS = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
const FACTORY_BRANCH = 'factory/af-9-change';
const AUTH_ENV = `1|http.extraheader|AUTHORIZATION: basic ${BASIC_CREDENTIALS}`;
const NO_AUTH_ENV = '||';
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

describe('createGitAdapter.pushBranch', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('pushes the branch to the remote and leaves the base branch alone', async () => {
    await adapter.cloneBranch({
      url: sandbox.remote(),
      branch: BASE_BRANCH,
      dir: sandbox.workDir(),
      token: TOKEN,
    });
    const dir = sandbox.workDir();
    const patch = await sandbox.makePatch({
      edit: ({ dir: scratch }) => writeFile(join(scratch, 'README.md'), 'HELLO\nworld\n'),
    });

    await adapter.createBranch({ dir, branch: FACTORY_BRANCH });
    await adapter.applyAndCommit({ dir, patch, message: 'AF-9: shout hello', author: AUTHOR });
    await adapter.pushBranch({ dir, branch: FACTORY_BRANCH, token: TOKEN });

    const head = await adapter.headCommit({ dir });

    expect(
      git({ cwd: sandbox.remote(), args: ['rev-parse', `refs/heads/${FACTORY_BRANCH}`] }).trim(),
    ).toBe(head);
    expect(
      git({ cwd: sandbox.remote(), args: ['rev-parse', `refs/heads/${BASE_BRANCH}`] }).trim(),
    ).not.toBe(head);
  });

  // argv is readable by every local user through ps; a process's environment is not.
  it('hands the token to clone and push through the environment, never argv', async () => {
    const logging = await envLoggingGit({ root: sandbox.root() });
    const logged = createGitAdapter({ gitBinary: logging.binary });
    const dir = sandbox.workDir();

    await logged.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });
    await logged.createBranch({ dir, branch: FACTORY_BRANCH });
    await logged.pushBranch({ dir, branch: FACTORY_BRANCH, token: TOKEN });

    const calls = await logging.calls();
    const authorised = calls.filter(({ env }) => env === AUTH_ENV);

    expect(authorised.map(({ argv }) => / (clone|push) /.exec(argv)?.[1])).toEqual([
      'clone',
      'push',
    ]);
    expect(calls.filter(({ env }) => env !== AUTH_ENV).map(({ env }) => env)).toEqual([
      NO_AUTH_ENV,
    ]);
    expect(calls.filter(({ argv }) => /extraheader|authorization/i.test(argv))).toEqual([]);
    expect(
      calls.filter(({ argv }) => argv.includes(TOKEN) || argv.includes(BASIC_CREDENTIALS)),
    ).toEqual([]);

    const config = await readFile(join(dir, '.git', 'config'), 'utf8');

    expect(config).not.toMatch(/extraheader/i);
    expect(config).not.toContain(BASIC_CREDENTIALS);
  });
});

const FORCING_PUSH_ARGUMENT = /(^| )(-f|--force\S*|\+\S*)( |$)/;
const COMMIT_SHA = 'a'.repeat(40);

const remoteTip = ({ branch }: { branch: string }) =>
  git({ cwd: sandbox.remote(), args: ['rev-parse', `refs/heads/${branch}`] }).trim();

describe('createGitAdapter.pushCommit', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('pushes "<sha>:refs/heads/<branch>" to origin and nothing that forces', async () => {
    const logging = await sandbox.loggingGit();
    const logged = createGitAdapter({ gitBinary: logging.binary });
    const { dir, first } = await commitsInBaseClone({ adapter, sandbox });

    await logged.pushCommit({ dir, commit: first, branch: FACTORY_BRANCH, token: TOKEN });

    const [pushCall] = (await logging.calls()).filter((call) => / push /.test(call));

    expect(pushCall).toMatch(new RegExp(` push origin ${first}:refs/heads/${FACTORY_BRANCH}$`));
    expect(pushCall).not.toMatch(FORCING_PUSH_ARGUMENT);
  });

  it('creates the branch at the commit without a local branch or a change to the base branch', async () => {
    const { dir, base, first } = await commitsInBaseClone({ adapter, sandbox });

    await adapter.pushCommit({ dir, commit: first, branch: FACTORY_BRANCH, token: TOKEN });

    expect(remoteTip({ branch: FACTORY_BRANCH })).toBe(first);
    expect(remoteTip({ branch: BASE_BRANCH })).toBe(base);
    expect(git({ cwd: dir, args: ['branch', '--format=%(refname:short)'] }).trim()).toBe(
      BASE_BRANCH,
    );
  });

  it('moves the branch forward to a commit that contains its tip', async () => {
    const { dir, first, child } = await commitsInBaseClone({ adapter, sandbox });

    await adapter.pushCommit({ dir, commit: first, branch: FACTORY_BRANCH, token: TOKEN });
    await adapter.pushCommit({ dir, commit: child, branch: FACTORY_BRANCH, token: TOKEN });

    expect(remoteTip({ branch: FACTORY_BRANCH })).toBe(child);
  });

  it('rejects a commit that does not contain the branch tip and leaves the branch alone', async () => {
    const { dir, first, rival } = await commitsInBaseClone({ adapter, sandbox });

    await adapter.pushCommit({ dir, commit: first, branch: FACTORY_BRANCH, token: TOKEN });

    await expect(
      adapter.pushCommit({ dir, commit: rival, branch: FACTORY_BRANCH, token: TOKEN }),
    ).rejects.toThrow(/^git push failed: exit status \d+$/);

    expect(remoteTip({ branch: FACTORY_BRANCH })).toBe(first);
  });

  it.each([
    ['a commit that is not an object id', 'main', FACTORY_BRANCH],
    ['a commit that looks like an option', '--delete', FACTORY_BRANCH],
    ['a branch that looks like a refspec', COMMIT_SHA, ':main'],
    ['a branch that forces', COMMIT_SHA, '+main'],
  ])('refuses %s before running git', async (_, commit, branch) => {
    const logging = await sandbox.loggingGit();
    const logged = createGitAdapter({ gitBinary: logging.binary });

    await expect(
      logged.pushCommit({ dir: sandbox.workDir(), commit, branch, token: TOKEN }),
    ).rejects.toThrow(/is not valid$/);

    expect(await logging.calls()).toEqual([]);
  });

  it('hands the token to fetchRemoteBranch and pushCommit through the environment, never argv', async () => {
    const logging = await envLoggingGit({ root: sandbox.root() });
    const logged = createGitAdapter({ gitBinary: logging.binary });
    const { dir, first } = await commitsInBaseClone({ adapter, sandbox });

    await logged.fetchRemoteBranch({ dir, branch: BASE_BRANCH, token: TOKEN });
    await logged.pushCommit({ dir, commit: first, branch: FACTORY_BRANCH, token: TOKEN });

    const calls = await logging.calls();
    const authorised = calls.filter(({ env }) => env === AUTH_ENV);

    expect(authorised.map(({ argv }) => / (ls-remote|fetch|push) /.exec(argv)?.[1])).toEqual([
      'ls-remote',
      'fetch',
      'push',
    ]);
    expect(
      calls.filter(({ argv }) => argv.includes(TOKEN) || argv.includes(BASIC_CREDENTIALS)),
    ).toEqual([]);
    expect(calls.filter(({ argv }) => /extraheader|authorization/i.test(argv))).toEqual([]);
    expect(await readFile(join(dir, '.git', 'config'), 'utf8')).not.toMatch(/extraheader/i);
  });
});
