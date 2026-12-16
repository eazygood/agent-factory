import { getEventListeners } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { containerInput } from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const TIMEOUT_MS = 5_000;
const KILL_GRACE_MS = 2_000;
const MISSING_BINARY = '/nonexistent/docker';

const fake = useFakeDocker();
const runContainer = ({ dockerBinary = fake.binary() }: { dockerBinary?: string } = {}) =>
  createRunContainer({ dockerBinary, killGraceMs: KILL_GRACE_MS });

const abortListeners = ({ signal }: { signal: AbortSignal }) => getEventListeners(signal, 'abort');

// The adapter's timers are faked, so a timer left behind shows up in the count instead of
// firing harmlessly later. The count is read right after start, so a probe that sees nothing
// would fail here rather than pass the "nothing is left" check vacuously.
const startRun = ({ timeoutMs = TIMEOUT_MS }: { timeoutMs?: number } = {}) => {
  const controller = new AbortController();
  const { input } = containerInput({ timeoutMs, signal: controller.signal });
  const running = runContainer()(input);

  expect(vi.getTimerCount()).toBe(1);
  expect(abortListeners({ signal: controller.signal })).toHaveLength(1);

  return { controller, running };
};

const expectNothingLeft = ({ signal }: { signal: AbortSignal }) => {
  expect(vi.getTimerCount()).toBe(0);
  expect(abortListeners({ signal })).toHaveLength(0);
};

describe('createRunContainer releases its timers and its abort listener', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('when the container exits on its own', async () => {
    const { controller, running } = startRun();

    await running;

    expectNothingLeft({ signal: controller.signal });
  });

  it('when docker cannot be started', async () => {
    const controller = new AbortController();
    const { input } = containerInput({ timeoutMs: TIMEOUT_MS, signal: controller.signal });

    await expect(runContainer({ dockerBinary: MISSING_BINARY })(input)).rejects.toThrow(
      'Could not run',
    );

    expectNothingLeft({ signal: controller.signal });
  });

  it('when the timeout kills the container', async () => {
    await fake.configure({ config: { hang: true } });
    const { controller, running } = startRun();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);

    // The timeout has fired, the grace timer for the SIGKILL fallback is now pending.
    expect(vi.getTimerCount()).toBe(1);
    expect(abortListeners({ signal: controller.signal })).toHaveLength(1);
    expect(await running).toMatchObject({ timedOut: true, aborted: false });
    expectNothingLeft({ signal: controller.signal });
  });

  it('when an abort kills the container before the timeout fires', async () => {
    await fake.configure({ config: { hang: true } });
    const { controller, running } = startRun();

    controller.abort();

    // The timeout timer and the SIGKILL grace timer are both pending until the run settles.
    expect(vi.getTimerCount()).toBe(2);
    expect(await running).toMatchObject({ timedOut: false, aborted: true });
    expectNothingLeft({ signal: controller.signal });
  });

  it('when the SIGKILL fallback ends a container that ignores docker kill', async () => {
    await fake.configure({ config: { ignoreKill: true } });
    const { controller, running } = startRun();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(KILL_GRACE_MS);

    expect(await running).toEqual({ exitCode: null, timedOut: true, aborted: false });
    expectNothingLeft({ signal: controller.signal });
  });
});
