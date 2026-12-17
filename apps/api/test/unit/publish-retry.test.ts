import { describe, expect, it } from 'vitest';

import { PUBLISH_ATTEMPTS, PUBLISH_BACKOFF_MS } from '../../src/entities/run-constants.ts';
import { abortableSleep } from '../../src/managers/github/run-pipeline/publish-retry.ts';

const LONG_DELAY_MS = 3_600_000;

describe('publish retry policy', () => {
  it('has one backoff between each pair of attempts', () => {
    expect(PUBLISH_BACKOFF_MS).toHaveLength(PUBLISH_ATTEMPTS - 1);
  });
});

describe('abortableSleep', () => {
  it('resolves at once when the signal is already aborted', async () => {
    await expect(
      abortableSleep({ delayMs: LONG_DELAY_MS, signal: AbortSignal.abort() }),
    ).resolves.toBeUndefined();
  });

  it('resolves early when the signal aborts during the wait', async () => {
    const controller = new AbortController();
    const waiting = abortableSleep({ delayMs: LONG_DELAY_MS, signal: controller.signal });

    controller.abort();

    await expect(waiting).resolves.toBeUndefined();
  });

  it('lets an error that is not the abort surface', async () => {
    const notADelay = 'soon' as unknown as number;

    await expect(
      abortableSleep({ delayMs: notADelay, signal: new AbortController().signal }),
    ).rejects.toThrow(TypeError);
  });

  it('waits for the delay while nothing aborts', async () => {
    const started = performance.now();

    await abortableSleep({ delayMs: 20, signal: new AbortController().signal });

    expect(performance.now() - started).toBeGreaterThanOrEqual(15);
  });
});
