import { chmod, readFile, writeFile } from 'node:fs/promises';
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

const TOKEN = 'ghs_gitTokenValue123';
const BASIC_CREDENTIALS = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
const FACTORY_BRANCH = 'factory/af-9-change';
const EXECUTABLE_MODE = 0o755;
const AUTH_ENV = `1|http.extraheader|AUTHORIZATION: basic ${BASIC_CREDENTIALS}`;
const NO_AUTH_ENV = '||';
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

// Logs each call's argv and the three GIT_CONFIG_* variables, then runs the real git.
const envLoggingGit = async () => {
  const binary = join(sandbox.root(), 'env-logging-git.sh');
  const logPath = join(sandbox.root(), 'git-env.log');
  const line = '"$GIT_CONFIG_COUNT|$GIT_CONFIG_KEY_0|$GIT_CONFIG_VALUE_0|$*"';

  await writeFile(binary, `#!/bin/sh\nprintf '%s\\n' ${line} >> '${logPath}'\nexec git "$@"\n`);
  await chmod(binary, EXECUTABLE_MODE);

  return {
    binary,
    calls: async () =>
      (await readFile(logPath, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((entry) => {
          const [count, key, value, ...argv] = entry.split('|');

          return { env: `${count}|${key}|${value}`, argv: argv.join('|') };
        }),
  };
};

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
    const logging = await envLoggingGit();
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
