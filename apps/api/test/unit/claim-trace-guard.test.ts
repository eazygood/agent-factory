import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';

import { createOtelRunTracing } from '../../src/adapters/tracing/otel-run-tracing.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { ClaimOutcome, ClaimTrace } from '../../src/entities/run-tracing.ts';
import { loggerCapture } from '../support/model-proxy-fixtures.ts';
import {
  PRICED_MODEL,
  RUN_LOG_URL,
  TRACE_GROUP,
  captureTraces,
  checkTimes,
  claimFacts,
  pricedCall,
  sessionUsage,
} from '../support/trace-capture.ts';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const CHECK_NAMES = ['lint', 'test'];
const PULL_REQUEST_URL = 'https://github.com/owner/name/pull/12';
const FIXED_LABELS = new Set([
  'run',
  'generation',
  'unknown',
  'first',
  'repair',
  'passed',
  'failed',
  'succeeded',
  'exact',
  'at_least',
  'ERROR',
  'check_failed',
  'session_failed',
  'lease_lost',
  TRACE_GROUP,
  'worker-1',
  PRICED_MODEL,
  'some-model',
]);
const FAILURE_TEXTS = new Set<string>([
  RUN_FAILURES.agentError,
  RUN_FAILURES.checkFailed({ name: 'test', exitCode: 1 }),
]);

const throwingProcessor = ({ onStart }: { onStart: boolean }): SpanProcessor => ({
  forceFlush: () => Promise.resolve(),
  onStart: () => {
    if (onStart) {
      throw new Error('processor onStart canary');
    }
  },
  onEnd: () => {
    throw new Error('processor onEnd canary');
  },
  shutdown: () => Promise.resolve(),
});

const driveFullClaim = ({ claim }: { claim: ClaimTrace }): void => {
  claim.startSession({ sessionNumber: 1, kind: 'first' });
  claim.recordModelCall(pricedCall());
  claim.recordModelCall({ ...pricedCall(), model: 'some-model', costUsd: null });
  claim.recordModelCall({ ...pricedCall(), model: null, tokens: null, costUsd: null });
  claim.recordSessionUsage({ usage: sessionUsage({ unknownCalls: 1 }) });
  claim.recordCheck({
    name: 'lint',
    ...checkTimes,
    exitCode: 0,
    timedOut: false,
    outcome: 'passed',
  });
  claim.recordCheck({
    name: 'test',
    ...checkTimes,
    exitCode: 1,
    timedOut: false,
    outcome: 'failed',
  });
  claim.endSession({ failure: RUN_FAILURES.checkFailed({ name: 'test', exitCode: 1 }) });
  claim.startSession({ sessionNumber: 2, kind: 'repair' });
  claim.recordSessionUsage({ usage: null });
  claim.endSession({ failure: RUN_FAILURES.agentError });
  claim.recordPublish({ ...checkTimes, status: 'failed' });
  claim.end({
    status: 'succeeded',
    pullRequest: { number: 12, url: PULL_REQUEST_URL },
    usage: sessionUsage(),
    usageState: 'at_least',
  });
};

const isUrl = (value: string): boolean => URL.canParse(value) && /^https?:\/\//.test(value);

const isJsonOfNumbers = (value: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(value);

    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      Object.values(parsed).every((entry) => typeof entry === 'number')
    );
  } catch {
    return false;
  }
};

// OTel 1.10 types an attribute value as unknown, so each value is checked here at runtime.
const isAllowed = (value: unknown): boolean => {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return true;
  }

  if (typeof value !== 'string') {
    return false;
  }

  return (
    FAILURE_TEXTS.has(value) ||
    FIXED_LABELS.has(value) ||
    CHECK_NAMES.includes(value) ||
    isUrl(value) ||
    isJsonOfNumbers(value)
  );
};

describe('claim trace guard', () => {
  it('a span processor that throws never reaches the caller', async () => {
    for (const onStart of [true, false]) {
      const logger = loggerCapture();
      const tracing = createOtelRunTracing({
        spanProcessor: throwingProcessor({ onStart }),
        logger,
        runLogUrlOf: () => RUN_LOG_URL,
      });

      expect(() =>
        driveFullClaim({ claim: tracing.startClaim({ claim: claimFacts({ traceId: TRACE_ID }) }) }),
      ).not.toThrow();
      await expect(tracing.shutdown()).resolves.toBeUndefined();
      expect(logger.entries.length).toBeGreaterThan(0);
      for (const entry of logger.entries) {
        expect(entry.message).toBe('tracing failed');
        expect(Object.values(entry.details).every((value) => typeof value === 'number')).toBe(true);
      }
      expect(logger.text()).not.toContain('canary');
    }
  });

  it('a claim whose outcome cannot be described is still ended, and so exported', () => {
    const { tracing, spans, logger } = captureTraces();
    const claim = tracing.startClaim({ claim: claimFacts({ traceId: TRACE_ID }) });
    const outcome: ClaimOutcome = {
      status: 'succeeded',
      get pullRequest(): never {
        throw new Error('outcome canary');
      },
      usage: null,
      usageState: null,
    };

    expect(() => claim.end(outcome)).not.toThrow();
    expect(spans().map((span) => span.name)).toEqual(['claim']);
    expect(logger.entries.map((entry) => entry.message)).toEqual(['tracing failed']);
    expect(logger.text()).not.toContain('canary');
  });

  it('no exported attribute is free text', () => {
    const { tracing, spans } = captureTraces();

    driveFullClaim({
      claim: tracing.startClaim({ claim: claimFacts({ traceId: tracing.newTraceId() ?? '' }) }),
    });

    const values = spans().flatMap((span) => Object.values(span.attributes));
    const notAllowed = values.filter((value) => !isAllowed(value));

    expect(values.length).toBeGreaterThan(0);
    expect(notAllowed).toEqual([]);
  });
});
