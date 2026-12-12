import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import type { GitPort } from '../../src/entities/run-ports.ts';
import { GIT_CALL_NAMES, TOKEN, gitCalls } from '../support/git-adapter-calls.ts';
import { STUB_SLEEP_SECONDS, useStubGit } from '../support/stub-git.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

const SHORT_TIMEOUT_MS = 200;
const CLOCK_SLACK_MS = 20;
// Far below the stub's sleep, so only a kill can explain a rejection this quick.
const PROMPT_MS = (STUB_SLEEP_SECONDS * 1000) / 3;
const STDERR_SECRET = 'fatal-stderr-secret';
const stubs = useStubGit();

describe('createGitAdapter signals', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('kills git when the signal aborts mid-call and rejects promptly', async () => {
    const { binary, marker } = await stubs.sleeper();
    const adapter = createGitAdapter({ gitBinary: binary });
    const controller = new AbortController();
    const startedAt = Date.now();
    const outcome = expect(
      adapter.headCommit({ dir: stubs.dir(), signal: controller.signal }),
    ).rejects.toThrow('git rev-parse failed');

    await stubs.waitStarted({ marker });
    controller.abort();
    await outcome;

    expect(Date.now() - startedAt).toBeLessThan(PROMPT_MS);
  });

  it.each(GIT_CALL_NAMES)(
    '%s never starts git on a signal that is already aborted',
    async (name) => {
      const { binary, marker } = await stubs.sleeper();
      const adapter = createGitAdapter({ gitBinary: binary });
      const call = gitCalls({ dir: stubs.dir() })[name];

      await expect(call({ adapter, limits: { signal: AbortSignal.abort() } })).rejects.toThrow(
        /^git \S+ failed/,
      );
      expect(await stubs.exists({ file: marker })).toBe(false);
    },
  );
});

describe('createGitAdapter timeouts', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  // Not a marker file: a freshly written script can take longer than the timeout to start on
  // macOS. SIGKILL is the proof that git was running and was killed, and a rejection before the
  // timeout would mean it never ran.
  it.each(GIT_CALL_NAMES)(
    '%s kills git at the caller timeout and rejects promptly',
    async (name) => {
      const { binary } = await stubs.sleeper();
      const adapter = createGitAdapter({ gitBinary: binary });
      const call = gitCalls({ dir: stubs.dir() })[name];
      const startedAt = Date.now();

      await expect(call({ adapter, limits: { timeoutMs: SHORT_TIMEOUT_MS } })).rejects.toThrow(
        /^git \S+ failed: SIGKILL$/,
      );

      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(SHORT_TIMEOUT_MS - CLOCK_SLACK_MS);
      expect(Date.now() - startedAt).toBeLessThan(PROMPT_MS);
    },
  );
});

describe('createGitAdapter rejections', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('name the subcommand and the cause only, on a timeout and on an abort', async () => {
    const { binary, marker } = await stubs.sleeper({ stderr: STDERR_SECRET });
    const adapter = createGitAdapter({ gitBinary: binary });
    const call = gitCalls({ dir: stubs.dir() }).cloneBranch;
    const controller = new AbortController();

    const timedOut = await call({ adapter, limits: { timeoutMs: SHORT_TIMEOUT_MS } }).catch(
      (error: Error) => error,
    );
    const aborting = call({ adapter, limits: { signal: controller.signal } }).catch(
      (error: Error) => error,
    );

    await stubs.waitStarted({ marker });
    controller.abort();
    const aborted = await aborting;

    expect(timedOut).toEqual(new Error('git clone failed: SIGKILL'));
    expect(aborted).toEqual(new Error('git clone failed: ABORT_ERR'));

    for (const error of [timedOut, aborted]) {
      const text = `${(error as Error).message}${(error as Error).stack ?? ''}`;

      expect(text).not.toContain(STDERR_SECRET);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString('base64'));
      expect(text).not.toContain('example.test');
    }
  });

  it('say the same for a signal that was aborted before the call', async () => {
    const { binary } = await stubs.sleeper();
    const adapter = createGitAdapter({ gitBinary: binary });
    const call = gitCalls({ dir: stubs.dir() }).pushBranch;

    await expect(call({ adapter, limits: { signal: AbortSignal.abort() } })).rejects.toEqual(
      new Error('git push failed: ABORT_ERR'),
    );
  });
});

describe('createGitAdapter', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('is assignable to GitPort', () => {
    const port: GitPort = createGitAdapter();

    expect(Object.keys(port)).toContain('cloneBranch');
  });
});
