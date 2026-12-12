import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

import { waitFor } from './wait-for.ts';

const EXECUTABLE_MODE = 0o755;
const POLL_INTERVAL_MS = 20;
const START_TIMEOUT_MS = 5_000;
export const STUB_SLEEP_SECONDS = 30;

// Stand-ins for the git binary: a shell script the test controls, in a directory of its own. Each
// script gets a `marker` path, so a test can tell whether the binary ever started.
export const useStubGit = () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'stub-git-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const path = ({ name }: { name: string }) => join(dir, name);

  const stub = async ({ body }: { body: (input: { marker: string }) => string }) => {
    const binary = path({ name: 'stub-git.sh' });
    const marker = path({ name: 'started' });

    await writeFile(binary, `#!/bin/sh\n${body({ marker })}\n`);
    await chmod(binary, EXECUTABLE_MODE);

    return { binary, marker };
  };

  // `exec`, so the sleep replaces the shell and a kill of the process ends it.
  const sleeper = ({ stderr = '' }: { stderr?: string } = {}) =>
    stub({
      body: ({ marker }) =>
        `touch '${marker}'\n${stderr === '' ? '' : `echo '${stderr}' >&2\n`}exec sleep ${STUB_SLEEP_SECONDS}`,
    });

  const exists = ({ file }: { file: string }) =>
    stat(file).then(
      () => true,
      () => false,
    );

  const waitStarted = ({ marker }: { marker: string }) =>
    waitFor({
      check: () => exists({ file: marker }),
      timeoutMs: START_TIMEOUT_MS,
      intervalMs: POLL_INTERVAL_MS,
    });

  return { dir: () => dir, path, stub, sleeper, exists, waitStarted };
};
