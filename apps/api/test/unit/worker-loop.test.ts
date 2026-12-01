import { describe, expect, it, vi } from 'vitest';

import { runWorkerLoop } from '../../src/worker/worker-loop.ts';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('runWorkerLoop', () => {
  it('logs a failed poll and polls again', async () => {
    const controller = new AbortController();
    const workNext = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error('connection refused'))
      .mockImplementationOnce(() => {
        controller.abort();

        return Promise.resolve(true);
      });
    const logger = silentLogger();

    await runWorkerLoop({ workNext, pollIntervalMs: 1, signal: controller.signal, logger });

    expect(workNext).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('finishes the work in flight after abort and starts no more', async () => {
    const controller = new AbortController();
    let finished = false;
    const workNext = vi.fn<() => Promise<boolean>>().mockImplementation(async () => {
      controller.abort();
      await new Promise((resolve) => setImmediate(resolve));
      finished = true;

      return true;
    });

    await runWorkerLoop({
      workNext,
      pollIntervalMs: 1,
      signal: controller.signal,
      logger: silentLogger(),
    });

    expect(finished).toBe(true);
    expect(workNext).toHaveBeenCalledOnce();
  });

  it('wakes from an idle sleep on abort without throwing', async () => {
    const controller = new AbortController();
    const workNext = vi.fn<() => Promise<boolean>>().mockImplementation(() => {
      setImmediate(() => controller.abort());

      return Promise.resolve(false);
    });
    const startedAt = Date.now();

    await runWorkerLoop({
      workNext,
      pollIntervalMs: 60_000,
      signal: controller.signal,
      logger: silentLogger(),
    });

    expect(workNext).toHaveBeenCalledOnce();
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });
});
