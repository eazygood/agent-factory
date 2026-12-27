import type * as ChildProcess from 'node:child_process';
import { execFile } from 'node:child_process';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { GIT_LOCAL_TIMEOUT_MS, GIT_NETWORK_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import { GIT_CALL_NAMES, gitCalls } from '../support/git-adapter-calls.ts';
import { useStubGit } from '../support/stub-git.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

// The real execFile still runs; the spy only records the options it was given.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();

  return { ...actual, execFile: vi.fn(actual.execFile) };
});

const NETWORK_CALLS = new Set(['cloneBranch', 'fetchRemoteBranch', 'pushCommit']);
const CALLER_TIMEOUT_MS = 12_345;
const stubs = useStubGit();

afterEach(() => {
  vi.mocked(execFile).mockClear();
});

type Options = { timeout?: number; signal?: AbortSignal; killSignal?: string };

const optionsOfEveryGitRun = () =>
  vi.mocked(execFile).mock.calls.map((call) => call[2] as unknown as Options);

// A git that succeeds for every call and prints something, so a call that reads the output has
// output to read: shaped as merge-tree's, an id and a stage entry, so mergeCommits goes on to grep.
const succeedingGit = async () => {
  const { binary } = await stubs.stub({
    body: () => "printf '%040d\\000100644 0 2\\tpath\\000' 0",
  });

  return createGitAdapter({ gitBinary: binary });
};

describe('createGitAdapter default timeouts', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each(GIT_CALL_NAMES)(
    '%s gets the default for its kind when the caller passes none',
    async (name) => {
      const adapter = await succeedingGit();

      await gitCalls({ dir: stubs.dir() })[name]({ adapter, limits: {} });

      const timeouts = optionsOfEveryGitRun().map((options) => options.timeout);
      const expected = NETWORK_CALLS.has(name) ? GIT_NETWORK_TIMEOUT_MS : GIT_LOCAL_TIMEOUT_MS;

      expect(timeouts.length).toBeGreaterThan(0);
      expect(timeouts.every((timeout) => timeout === expected)).toBe(true);
    },
  );

  it.each(GIT_CALL_NAMES)('%s uses the caller timeout instead of the default', async (name) => {
    const adapter = await succeedingGit();

    await gitCalls({ dir: stubs.dir() })[name]({
      adapter,
      limits: { timeoutMs: CALLER_TIMEOUT_MS },
    });

    expect(optionsOfEveryGitRun().every((options) => options.timeout === CALLER_TIMEOUT_MS)).toBe(
      true,
    );
  });

  it('pins the two defaults to the spec values', () => {
    expect(GIT_NETWORK_TIMEOUT_MS).toBe(300_000);
    expect(GIT_LOCAL_TIMEOUT_MS).toBe(60_000);
  });
});

describe('createGitAdapter kill settings', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each(GIT_CALL_NAMES)(
    '%s hands the caller signal to every git run and kills with SIGKILL',
    async (name) => {
      const adapter = await succeedingGit();
      const { signal } = new AbortController();

      await gitCalls({ dir: stubs.dir() })[name]({ adapter, limits: { signal } });

      const runs = optionsOfEveryGitRun();

      expect(runs.length).toBeGreaterThan(0);
      expect(runs.every((options) => options.signal === signal)).toBe(true);
      expect(runs.every((options) => options.killSignal === 'SIGKILL')).toBe(true);
    },
  );
});

describe(
  'createGitAdapter with a signal that is already aborted',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    // The rejection text alone cannot tell a run that never started from one that was killed at
    // once, so the spy is what shows git was never spawned.
    it.each(GIT_CALL_NAMES)('%s rejects without spawning git', async (name) => {
      const adapter = await succeedingGit();
      const controller = new AbortController();

      controller.abort();

      await expect(
        gitCalls({ dir: stubs.dir() })[name]({ adapter, limits: { signal: controller.signal } }),
      ).rejects.toThrow(/^git \S+ failed: ABORT_ERR$/u);
      expect(vi.mocked(execFile)).not.toHaveBeenCalled();
    });
  },
);
