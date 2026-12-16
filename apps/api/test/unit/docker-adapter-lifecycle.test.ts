import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { CONTAINER_NAME, containerInput } from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const SHORT_TIMEOUT_MS = 150;
const SHORT_GRACE_MS = 150;
const SETTLE_MS = 300;
const KILLED_EXIT_CODE = 137;
// The fake docker is a real node process, so under parallel load it can start late.
const STARTUP_WAIT_MS = 5_000;

const fake = useFakeDocker();
const runContainer = ({ killGraceMs }: { killGraceMs?: number } = {}) =>
  createRunContainer({ dockerBinary: fake.binary(), killGraceMs });

const kills = async () => (await fake.calls()).filter(({ command }) => command === 'kill');

describe('createRunContainer timeout', () => {
  it('runs docker kill on the container and reports timedOut', async () => {
    await fake.configure({ config: { hang: true } });
    const { input } = containerInput({ timeoutMs: SHORT_TIMEOUT_MS });

    const result = await runContainer()(input);

    expect(result).toEqual({ exitCode: KILLED_EXIT_CODE, timedOut: true, aborted: false });
    expect(await kills()).toEqual([{ command: 'kill', args: [CONTAINER_NAME], env: {} }]);
    expect(await fake.killedContainer()).toBe(CONTAINER_NAME);
  });

  it('reports the exit and does not kill the container when it ends before the timeout', async () => {
    const { input } = containerInput();

    const result = await runContainer()(input);

    expect(result).toEqual({ exitCode: 0, timedOut: false, aborted: false });
    expect(await kills()).toEqual([]);
  });
});

describe('createRunContainer abort', () => {
  it('runs docker kill and reports aborted when the signal fires mid-run', async () => {
    await fake.configure({ config: { hang: true } });
    const controller = new AbortController();
    const { input } = containerInput({ signal: controller.signal });

    const running = runContainer()(input);

    setTimeout(() => controller.abort(), SHORT_TIMEOUT_MS);
    const result = await running;

    expect(result).toEqual({ exitCode: KILLED_EXIT_CODE, timedOut: false, aborted: true });
    expect(await kills()).toHaveLength(1);
    expect(await fake.killedContainer()).toBe(CONTAINER_NAME);
  });

  it('does not spawn anything for a signal that is already aborted', async () => {
    const { input, lines } = containerInput({ signal: AbortSignal.abort() });

    const result = await runContainer()(input);

    expect(result).toEqual({ exitCode: null, timedOut: false, aborted: true });
    expect(await fake.calls()).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('kills only once when the timeout and an abort both fire', async () => {
    await fake.configure({ config: { hang: true } });
    const controller = new AbortController();
    const { input } = containerInput({ timeoutMs: SHORT_TIMEOUT_MS, signal: controller.signal });

    const running = runContainer()(input);

    setTimeout(() => controller.abort(), SHORT_TIMEOUT_MS);
    const result = await running;

    expect(result.timedOut || result.aborted).toBe(true);
    expect(await kills()).toHaveLength(1);
  });
});

describe('createRunContainer when docker kill does not stop the container', () => {
  it('kills the container again, sends SIGKILL after the grace period and still resolves', async () => {
    await fake.configure({ config: { ignoreKill: true } });
    const { input } = containerInput({ timeoutMs: SHORT_TIMEOUT_MS });
    const startedAt = Date.now();

    const result = await runContainer({ killGraceMs: SHORT_GRACE_MS })(input);

    expect(result).toEqual({ exitCode: null, timedOut: true, aborted: false });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(SHORT_TIMEOUT_MS + SHORT_GRACE_MS - 50);
    await vi.waitFor(async () => expect(await kills()).toHaveLength(2), STARTUP_WAIT_MS);
  });

  // The first kill can land before docker run has created the container; the second catches it.
  it('runs docker kill a second time before SIGKILL for an abort before the start', async () => {
    await fake.configure({ config: { ignoreKill: true } });
    const controller = new AbortController();
    const { input } = containerInput({ signal: controller.signal });

    const running = runContainer({ killGraceMs: SHORT_GRACE_MS })(input);

    controller.abort();

    expect(await running).toEqual({ exitCode: null, timedOut: false, aborted: true });
    await vi.waitFor(
      async () =>
        expect(await kills()).toEqual([
          { command: 'kill', args: [CONTAINER_NAME], env: {} },
          { command: 'kill', args: [CONTAINER_NAME], env: {} },
        ]),
      STARTUP_WAIT_MS,
    );
  });

  it('does the same for an abort', async () => {
    await fake.configure({ config: { ignoreKill: true } });
    const controller = new AbortController();
    const { input } = containerInput({ signal: controller.signal });

    const running = runContainer({ killGraceMs: SHORT_GRACE_MS })(input);

    setTimeout(() => controller.abort(), SHORT_TIMEOUT_MS);

    expect(await running).toEqual({ exitCode: null, timedOut: false, aborted: true });
  });

  it('delivers no more lines once it has resolved', async () => {
    await fake.configure({
      config: { ignoreKill: true, output: [{ text: 'before\n' }] },
    });
    const controller = new AbortController();
    const { input, lines } = containerInput({ signal: controller.signal });

    const running = runContainer({ killGraceMs: SHORT_GRACE_MS })(input);

    // Stopped only after the first line, so a late start cannot leave the run with no line.
    await vi.waitFor(() => expect(lines).toHaveLength(1), STARTUP_WAIT_MS);
    controller.abort();
    await running;
    const delivered = lines.length;

    await sleep(SETTLE_MS);

    expect(lines).toHaveLength(delivered);
    expect(lines).toEqual([{ stream: 'stdout', line: 'before' }]);
  });
});
