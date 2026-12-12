import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WRONG_API_TOKEN } from '../support/api-token.ts';
import { FULL_NAME, UNUSED_PORT, useConfigureRepoCli } from '../support/configure-repo-cli.ts';
import { CONFIG_REPO } from '../support/repo-config-fixtures.ts';

const UNKNOWN_REPO = 'nobody/nothing';
const UNKNOWN_REPO_MESSAGE = `Repo ${UNKNOWN_REPO} is not known to the factory. Install the GitHub App on it first.`;
const MISSING_TOKEN_MESSAGE = 'FACTORY_API_TOKEN is not set';

describe('repo:configure failures', () => {
  const { run, exec, stored, directory, writeChecksFile } = useConfigureRepoCli();

  it('exits 1 for a repo the factory does not know', async () => {
    const { exitCode, log, error } = await run({ argv: ['--repo', UNKNOWN_REPO, '--allow', 'a'] });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: [UNKNOWN_REPO_MESSAGE],
    });
  });

  it('exits 1 with the message alone from the real entry point for an unknown repo', async () => {
    const failure = await exec({ argv: ['--repo', UNKNOWN_REPO, '--allow', 'alice'] }).catch(
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({ code: 1, stdout: '', stderr: `${UNKNOWN_REPO_MESSAGE}\n` });
  });

  it('exits 1 with the API message when the API refuses the patch', async () => {
    const { exitCode, error } = await run({
      argv: ['--repo', FULL_NAME, '--allow', 'not a login'],
    });

    expect(exitCode).toBe(1);
    expect(error).toEqual([expect.stringContaining('must match pattern')]);
    expect((await stored()).allowed_senders).toEqual([CONFIG_REPO.owner]);
  });

  it.each([
    ['nothing to change', ['--repo', FULL_NAME], 'Nothing to configure'],
    ['no repo', ['--allow', 'alice'], 'Expected --repo owner/name'],
    ['a malformed repo', ['--repo', 'alpha', '--allow', 'alice'], 'Expected owner/name'],
    ['an unknown option', ['--repo', FULL_NAME, '--deny', 'alice'], "Unknown option '--deny'"],
  ])('exits 1 for %s, before any request', async (_name, argv, message) => {
    const { exitCode, log, error } = await run({ argv, apiPort: UNUSED_PORT });

    expect({ exitCode, log }).toEqual({ exitCode: 1, log: [] });
    expect(error.join('\n')).toContain(message);
  });

  it('exits 1 without a stack trace when the checks file is missing', async () => {
    const missing = join(directory(), 'missing.json');

    const { exitCode, error } = await run({
      argv: ['--repo', FULL_NAME, '--checks-file', missing],
    });

    expect({ exitCode, error }).toEqual({
      exitCode: 1,
      error: [`Cannot read the checks file ${missing}`],
    });
  });

  it('exits 1 without echoing the file when the checks file is not JSON', async () => {
    const path = await writeChecksFile({ content: 'TOKEN=hunter2 {not json' });

    const { exitCode, error } = await run({ argv: ['--repo', FULL_NAME, '--checks-file', path] });

    expect({ exitCode, error }).toEqual({
      exitCode: 1,
      error: [`The checks file ${path} is not valid JSON`],
    });
  });

  it('exits 1 with the API message when the checks file holds invalid checks', async () => {
    const path = await writeChecksFile({
      content: JSON.stringify([{ name: 'Unit', command: 'x' }]),
    });

    const { exitCode, error } = await run({ argv: ['--repo', FULL_NAME, '--checks-file', path] });

    expect(exitCode).toBe(1);
    expect(error).toEqual([expect.stringContaining('must match pattern')]);
    expect((await stored()).checks).toEqual([]);
  });

  it('says the API is not reachable when nothing listens', async () => {
    const { exitCode, error } = await run({
      argv: ['--repo', FULL_NAME, '--allow', 'alice'],
      apiPort: UNUSED_PORT,
    });

    expect(exitCode).toBe(1);
    expect(error).toEqual([
      `API not reachable at http://127.0.0.1:${UNUSED_PORT}/api. Is the API running? Start it with pnpm dev.`,
    ]);
  });

  it('exits 1 before any request when FACTORY_API_TOKEN is not set', async () => {
    const { exitCode, log, error } = await run({
      argv: ['--repo', FULL_NAME, '--allow', 'alice'],
      apiPort: UNUSED_PORT,
      apiToken: null,
    });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: [MISSING_TOKEN_MESSAGE],
    });
  });

  it('exits 1 with the message alone from the real entry point without a token', async () => {
    const failure = await exec({
      argv: ['--repo', FULL_NAME, '--allow', 'alice'],
      apiToken: null,
    }).catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: 1, stdout: '', stderr: `${MISSING_TOKEN_MESSAGE}\n` });
    expect((await stored()).allowed_senders).toEqual([CONFIG_REPO.owner]);
  });

  it('exits 1 and changes nothing when the API refuses the token', async () => {
    const { exitCode, log, error } = await run({
      argv: ['--repo', FULL_NAME, '--allow', 'alice'],
      apiToken: WRONG_API_TOKEN,
    });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: ['Missing or invalid API token'],
    });
    expect((await stored()).allowed_senders).toEqual([CONFIG_REPO.owner]);
  });
});
