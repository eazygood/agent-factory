import { describe, expect, it } from 'vitest';

import { WRONG_API_TOKEN } from '../support/api-token.ts';
import { FULL_NAME, UNUSED_PORT, useConfigureRepoCli } from '../support/configure-repo-cli.ts';

const UNKNOWN_REPO = 'nobody/nothing';

describe('repo:configure with only --repo', () => {
  const { run } = useConfigureRepoCli();

  it('exits 1 with the usual message for an unknown repo', async () => {
    const { exitCode, log, error } = await run({ argv: ['--repo', UNKNOWN_REPO] });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: [
        `Repo ${UNKNOWN_REPO} is not known to the factory. Install the GitHub App on it first.`,
      ],
    });
  });

  it('exits 1 before any request when FACTORY_API_TOKEN is not set', async () => {
    const { exitCode, log, error } = await run({
      argv: ['--repo', FULL_NAME],
      apiPort: UNUSED_PORT,
      apiToken: null,
    });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: ['FACTORY_API_TOKEN is not set'],
    });
  });

  it('exits 1 when the API refuses the token', async () => {
    const { exitCode, log, error } = await run({
      argv: ['--repo', FULL_NAME],
      apiToken: WRONG_API_TOKEN,
    });

    expect({ exitCode, log, error }).toEqual({
      exitCode: 1,
      log: [],
      error: ['Missing or invalid API token'],
    });
  });
});
