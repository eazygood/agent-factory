import { randomBytes } from 'node:crypto';

import { isValidTraceId } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace';

import { NO_CLAIM_TRACE, type RunTracingPort } from '../../entities/run-tracing.ts';
import type { Logger } from '../../types.ts';
import { createClaimTrace } from './claim-trace.ts';
import { TRACE_SHUTDOWN_TIMEOUT_MS } from './tracing-limits.ts';

const SERVICE_NAME = 'agent-factory-worker';
const SERVICE_NAME_KEY = 'service.name';
const TRACE_ID_BYTES = 16;
const TRACING_FAILED = 'tracing failed';

// All zeros is the one value of this length OTel rejects.
const randomTraceId = (): string => {
  let traceId = randomBytes(TRACE_ID_BYTES).toString('hex');

  while (!isValidTraceId(traceId)) {
    traceId = randomBytes(TRACE_ID_BYTES).toString('hex');
  }

  return traceId;
};

// A Langfuse that hangs must not hold the worker's exit, so the flush gets a fixed time.
const shutdownWithin = async ({ provider }: { provider: TracerProvider }): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, TRACE_SHUTDOWN_TIMEOUT_MS);
  });
  const flushed = Promise.resolve()
    .then(() => provider.shutdown())
    .catch(() => undefined);

  try {
    await Promise.race([flushed, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

// Plain OpenTelemetry, not Langfuse's SDK, so the destination stays swappable.
export const createOtelRunTracing = ({
  spanProcessor,
  logger,
  runLogUrlOf,
}: {
  spanProcessor: SpanProcessor;
  logger: Logger;
  runLogUrlOf: (input: { runId: number }) => string;
}): RunTracingPort => {
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ [SERVICE_NAME_KEY]: SERVICE_NAME }),
    spanProcessors: [spanProcessor],
  });
  const tracer = provider.getTracer(SERVICE_NAME);

  return {
    newTraceId: () => {
      try {
        return randomTraceId();
      } catch {
        logger.warn({}, TRACING_FAILED);

        return null;
      }
    },
    startClaim: ({ claim }) => {
      try {
        return createClaimTrace({
          tracer,
          claim,
          runLogUrl: runLogUrlOf({ runId: claim.runId }),
          logger,
        });
      } catch {
        logger.warn({ runId: claim.runId }, TRACING_FAILED);

        return NO_CLAIM_TRACE;
      }
    },
    shutdown: () => shutdownWithin({ provider }),
  };
};
