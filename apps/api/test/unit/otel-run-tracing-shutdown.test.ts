import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createOtelRunTracing } from '../../src/adapters/tracing/otel-run-tracing.ts';
import { TRACE_SHUTDOWN_TIMEOUT_MS } from '../../src/adapters/tracing/tracing-limits.ts';
import { loggerCapture } from '../support/model-proxy-fixtures.ts';
import { RUN_LOG_URL } from '../support/trace-capture.ts';

const processorShuttingDown = ({ shutdown }: { shutdown: () => Promise<void> }): SpanProcessor => ({
  forceFlush: () => Promise.resolve(),
  onStart: () => undefined,
  onEnd: () => undefined,
  shutdown,
});

const neverFinishes = (): Promise<void> => new Promise<void>(() => undefined);

describe('createOtelRunTracing, shutdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const tracingWith = ({ spanProcessor }: { spanProcessor: SpanProcessor }) =>
    createOtelRunTracing({
      spanProcessor,
      logger: loggerCapture(),
      runLogUrlOf: () => RUN_LOG_URL,
    });

  it('a span processor that never finishes shutting down holds shutdown for exactly its bound', async () => {
    const shutdown = vi.fn(neverFinishes);
    const tracing = tracingWith({ spanProcessor: processorShuttingDown({ shutdown }) });
    const finished = vi.fn();
    const shutdownDone = tracing.shutdown().then(finished);

    await vi.advanceTimersByTimeAsync(TRACE_SHUTDOWN_TIMEOUT_MS - 1);
    expect(shutdown).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toHaveBeenCalledOnce();
    await expect(shutdownDone).resolves.toBeUndefined();
  });

  it('a span processor that finishes at once ends shutdown at once and leaves no timer behind', async () => {
    const tracing = tracingWith({
      spanProcessor: processorShuttingDown({ shutdown: () => Promise.resolve() }),
    });

    await expect(tracing.shutdown()).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
