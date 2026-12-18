import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from '@opentelemetry/sdk-trace';

import { createOtelRunTracing } from '../../src/adapters/tracing/otel-run-tracing.ts';
import type { ModelUsage } from '../../src/entities/model-usage.ts';
import type { ClaimFacts, MeteredCall, RunTracingPort } from '../../src/entities/run-tracing.ts';
import { loggerCapture, type LoggerCapture } from './model-proxy-fixtures.ts';

export const TRACE_GROUP = 'owner/name#7';
export const RUN_LOG_URL = 'http://127.0.0.1:5173/runs/42/log';
export const PRICED_MODEL = 'claude-sonnet-5-5';
const CALL_STARTED_AT = new Date('2026-12-17T10:00:00.000Z');
const CALL_ENDED_AT = new Date('2026-12-17T10:00:02.000Z');

const defaultRunLogUrlOf = (): string => RUN_LOG_URL;

export const captureTraces = ({
  runLogUrlOf = defaultRunLogUrlOf,
}: { runLogUrlOf?: (input: { runId: number }) => string } = {}): {
  tracing: RunTracingPort;
  spans: () => ReadableSpan[];
  logger: LoggerCapture;
} => {
  const exporter = new InMemorySpanExporter();
  const logger = loggerCapture();
  const tracing = createOtelRunTracing({
    spanProcessor: new SimpleSpanProcessor({ exporter }),
    logger,
    runLogUrlOf,
  });

  return { tracing, spans: () => exporter.getFinishedSpans(), logger };
};

export const claimFacts = ({
  traceId,
  claimNumber = 1,
}: {
  traceId: string;
  claimNumber?: number;
}): ClaimFacts => ({
  traceId,
  runId: 42,
  ticketId: 9,
  repoOwner: 'owner',
  repoName: 'name',
  issueNumber: 7,
  workerId: 'worker-1',
  claimNumber,
});

export const pricedCall = (): MeteredCall => ({
  startedAt: CALL_STARTED_AT,
  endedAt: CALL_ENDED_AT,
  model: PRICED_MODEL,
  tokens: {
    inputTokens: 10,
    outputTokens: 5,
    cacheWrite5mTokens: 1,
    cacheWrite1hTokens: 2,
    cacheReadTokens: 3,
  },
  costUsd: 0.0123,
});

export const sessionUsage = ({
  costUsd = 0.05,
  unknownCalls = 0,
}: { costUsd?: number | null; unknownCalls?: number } = {}): ModelUsage => ({
  inputTokens: 20,
  outputTokens: 10,
  cacheWrite5mTokens: 2,
  cacheWrite1hTokens: 4,
  cacheReadTokens: 6,
  modelCalls: 2,
  unknownCalls,
  models: [PRICED_MODEL],
  costUsd,
});

export const checkTimes = { startedAt: CALL_ENDED_AT, endedAt: new Date('2026-12-17T10:00:05Z') };

export const spansNamed = ({
  spans,
  name,
}: {
  spans: ReadableSpan[];
  name: string;
}): ReadableSpan[] => spans.filter((span) => span.name === name);

export const onlySpanNamed = ({
  spans,
  name,
}: {
  spans: ReadableSpan[];
  name: string;
}): ReadableSpan => {
  const [span, ...others] = spansNamed({ spans, name });

  if (span === undefined || others.length > 0) {
    throw new Error(`expected exactly one "${name}" span`);
  }

  return span;
};

export const traceMetadataOf = ({ span, key }: { span: ReadableSpan; key: string }): unknown =>
  span.attributes[`langfuse.trace.metadata.${key}`];

export const metadataOf = ({ span, key }: { span: ReadableSpan; key: string }): unknown =>
  span.attributes[`langfuse.observation.metadata.${key}`];
