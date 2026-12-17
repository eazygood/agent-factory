import { afterEach, describe, expect, it } from 'vitest';

import { createLangfuseTracing } from '../../src/adapters/tracing/langfuse-tracing-adapter.ts';
import {
  TRACE_EXPORT_BATCH_MAX_SPANS,
  TRACE_QUEUE_MAX_SPANS,
  TRACE_SHUTDOWN_TIMEOUT_MS,
} from '../../src/adapters/tracing/tracing-limits.ts';
import type { RunTracingPort } from '../../src/entities/run-tracing.ts';
import {
  REFUSAL_BODY,
  startFakeLangfuse,
  type FakeLangfuse,
  type LangfuseBehavior,
} from '../support/fake-langfuse.ts';
import { loggerCapture, type LoggerCapture } from '../support/model-proxy-fixtures.ts';
import { RUN_LOG_URL, claimFacts, pricedCall } from '../support/trace-capture.ts';

const PUBLIC_KEY = 'pk-lf-test';
const SECRET_KEY = 'sk-lf-test-secret-do-not-echo';
const OTLP_TRACES_PATH = '/api/public/otel/v1/traces';
const SHUTDOWN_SLACK_MS = 1_000;
// Short enough that a hanging server is given up on well inside the test's own timeout.
const SHORT_EXPORT_TIMEOUT_MS = 300;
// Twice the queue, so the spans beyond it have to be dropped.
const MODEL_CALLS = TRACE_QUEUE_MAX_SPANS * 2;
// One batch goes out at once, when the first batch fills, and the shutdown flush sends the queue.
const MAX_EXPORT_REQUESTS = 1 + TRACE_QUEUE_MAX_SPANS / TRACE_EXPORT_BATCH_MAX_SPANS;
const EXPORT_FAILED = 'trace export failed';

describe('createLangfuseTracing', () => {
  const servers: FakeLangfuse[] = [];

  const tracingFor = async ({
    behavior,
    trailingSlash = false,
    exportTimeoutMs,
  }: {
    behavior: LangfuseBehavior;
    trailingSlash?: boolean;
    exportTimeoutMs?: number;
  }): Promise<{ tracing: RunTracingPort; server: FakeLangfuse; logger: LoggerCapture }> => {
    const server = await startFakeLangfuse({ behavior });
    const logger = loggerCapture();

    servers.push(server);

    return {
      server,
      logger,
      tracing: createLangfuseTracing({
        settings: {
          baseUrl: trailingSlash ? `${server.url}/` : server.url,
          publicKey: PUBLIC_KEY,
          secretKey: SECRET_KEY,
        },
        logger,
        runLogUrlOf: () => RUN_LOG_URL,
        ...(exportTimeoutMs === undefined ? {} : { exportTimeoutMs }),
      }),
    };
  };

  const driveOneClaim = ({ tracing }: { tracing: RunTracingPort }) => {
    const claim = tracing.startClaim({
      claim: claimFacts({ traceId: tracing.newTraceId() ?? '' }),
    });

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.recordModelCall(pricedCall());
    claim.endSession({ failure: null });
    claim.end({ status: 'succeeded', pullRequest: null, usage: null, usageState: null });

    return claim;
  };

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  it('spans go to the OTLP traces path with Basic auth', async () => {
    const { tracing, server } = await tracingFor({ behavior: 'accept' });

    driveOneClaim({ tracing });
    await tracing.shutdown();

    const [request] = server.seen;

    expect(server.seen).toHaveLength(1);
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe(OTLP_TRACES_PATH);
    expect(request?.headers.authorization).toBe(
      `Basic ${Buffer.from(`${PUBLIC_KEY}:${SECRET_KEY}`).toString('base64')}`,
    );
    expect(request?.headers['content-type']).toBe('application/x-protobuf');
    expect(request?.headers['x-langfuse-ingestion-version']).toBe('4');
  });

  it('a base URL that ends in a slash gives the same path, never //api', async () => {
    const { tracing, server } = await tracingFor({ behavior: 'accept', trailingSlash: true });

    driveOneClaim({ tracing });
    await tracing.shutdown();

    expect(server.seen.map((request) => request.url)).toEqual([OTLP_TRACES_PATH]);
  });

  it('a refusing Langfuse logs a fixed message and nothing it said', async () => {
    const { tracing, logger } = await tracingFor({ behavior: 'refuse' });

    driveOneClaim({ tracing });
    await tracing.shutdown();

    const exportFailures = logger.entries.filter((entry) => entry.message === EXPORT_FAILED);

    expect(exportFailures.length).toBeGreaterThan(0);
    expect(exportFailures[0]?.details).toEqual({ spans: expect.any(Number) as unknown });

    for (const secret of [REFUSAL_BODY, SECRET_KEY, 'Basic']) {
      expect(logger.text()).not.toContain(secret);
    }
  });

  it('a hanging Langfuse cannot hold shutdown past its bound', async () => {
    const { tracing, server } = await tracingFor({
      behavior: 'hang',
      exportTimeoutMs: SHORT_EXPORT_TIMEOUT_MS,
    });

    driveOneClaim({ tracing });

    const startedAt = performance.now();

    await expect(tracing.shutdown()).resolves.toBeUndefined();
    expect(server.seen.length).toBeGreaterThan(0);
    expect(performance.now() - startedAt).toBeLessThan(
      TRACE_SHUTDOWN_TIMEOUT_MS + SHUTDOWN_SLACK_MS,
    );
  });

  it('recording spans never waits for a Langfuse that hangs, and what it holds is bounded', async () => {
    const { tracing, server } = await tracingFor({
      behavior: 'hang',
      exportTimeoutMs: SHORT_EXPORT_TIMEOUT_MS,
    });
    const claim = tracing.startClaim({
      claim: claimFacts({ traceId: tracing.newTraceId() ?? '' }),
    });

    claim.startSession({ sessionNumber: 1, kind: 'first' });

    for (let call = 0; call < MODEL_CALLS; call += 1) {
      claim.recordModelCall(pricedCall());
    }

    // Nothing was awaited: the server has not even been given a turn to read the first request.
    expect(server.seen).toHaveLength(0);

    await tracing.shutdown();
    expect(server.seen.length).toBeGreaterThan(0);
    expect(server.seen.length).toBeLessThanOrEqual(MAX_EXPORT_REQUESTS);
  });
});
