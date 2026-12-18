import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  RUN_LOG_URL,
  TRACE_GROUP,
  captureTraces,
  checkTimes,
  claimFacts,
  metadataOf,
  onlySpanNamed,
  pricedCall,
  sessionUsage,
  spansNamed,
  traceMetadataOf,
} from '../support/trace-capture.ts';

const REMOTE_ROOT_SPAN_ID = '0123456789abcdef';
const TRACE_ID_FORMAT = /^[0-9a-f]{32}$/;
const TRACE_ID_SAMPLES = 5;
const PULL_REQUEST = { number: 12, url: 'https://github.com/owner/name/pull/12' };

describe('claim trace tree', () => {
  it('a one-session run is claim → session → model calls and checks, then publish', () => {
    const { tracing, spans } = captureTraces();
    const traceId = tracing.newTraceId() ?? '';
    const claim = tracing.startClaim({ claim: claimFacts({ traceId }) });

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.recordModelCall(pricedCall());
    claim.recordModelCall(pricedCall());
    claim.recordSessionUsage({ usage: sessionUsage() });
    claim.recordCheck({
      name: 'test',
      ...checkTimes,
      exitCode: 0,
      timedOut: false,
      outcome: 'passed',
    });
    claim.endSession({ failure: null });
    claim.recordPublish({ ...checkTimes, status: 'succeeded' });
    claim.end({
      status: 'succeeded',
      pullRequest: PULL_REQUEST,
      usage: sessionUsage(),
      usageState: 'exact',
    });

    const all = spans();
    const claimSpan = onlySpanNamed({ spans: all, name: 'claim' });
    const session = onlySpanNamed({ spans: all, name: 'session' });
    const calls = spansNamed({ spans: all, name: 'model call' });
    const check = onlySpanNamed({ spans: all, name: 'check' });
    const publish = onlySpanNamed({ spans: all, name: 'publish' });

    expect(all).toHaveLength(6);
    expect(calls).toHaveLength(2);
    expect(all.every((span) => span.spanContext().traceId === traceId)).toBe(true);
    expect(claimSpan.parentSpanContext?.spanId).toBe(REMOTE_ROOT_SPAN_ID);
    expect(session.parentSpanContext?.spanId).toBe(claimSpan.spanContext().spanId);
    for (const child of [...calls, check]) {
      expect(child.parentSpanContext?.spanId).toBe(session.spanContext().spanId);
    }
    expect(publish.parentSpanContext?.spanId).toBe(claimSpan.spanContext().spanId);
    for (const span of all) {
      expect(span.attributes['langfuse.trace.name']).toBe('run');
      expect(span.attributes['langfuse.session.id']).toBe(TRACE_GROUP);
      expect(traceMetadataOf({ span, key: 'runId' })).toBe(42);
      expect(traceMetadataOf({ span, key: 'ticketId' })).toBe(9);
      expect(traceMetadataOf({ span, key: 'issueNumber' })).toBe(7);
      expect(traceMetadataOf({ span, key: 'runLogUrl' })).toBe(RUN_LOG_URL);
    }
    expect(metadataOf({ span: claimSpan, key: 'claimNumber' })).toBe(1);
    expect(metadataOf({ span: claimSpan, key: 'workerId' })).toBe('worker-1');
    expect(metadataOf({ span: claimSpan, key: 'status' })).toBe('succeeded');
    expect(metadataOf({ span: claimSpan, key: 'pullRequestNumber' })).toBe(PULL_REQUEST.number);
    expect(metadataOf({ span: claimSpan, key: 'pullRequestUrl' })).toBe(PULL_REQUEST.url);
  });

  it('a repair run has a second session whose kind is repair and whose first ended with its failure text', () => {
    const { tracing, spans } = captureTraces();
    const claim = tracing.startClaim({
      claim: claimFacts({ traceId: tracing.newTraceId() ?? '' }),
    });
    const failure = RUN_FAILURES.checkFailed({ name: 'test', exitCode: 1 });

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.endSession({ failure });
    claim.startSession({ sessionNumber: 2, kind: 'repair' });
    claim.endSession({ failure: null });
    claim.end({ status: 'succeeded', pullRequest: null, usage: null, usageState: null });

    const [first, second] = spansNamed({ spans: spans(), name: 'session' });

    expect(metadataOf({ span: first!, key: 'sessionNumber' })).toBe(1);
    expect(metadataOf({ span: first!, key: 'kind' })).toBe('first');
    expect(metadataOf({ span: first!, key: 'failure' })).toBe(failure);
    expect(metadataOf({ span: second!, key: 'sessionNumber' })).toBe(2);
    expect(metadataOf({ span: second!, key: 'kind' })).toBe('repair');
    expect(metadataOf({ span: second!, key: 'failure' })).toBeUndefined();
  });

  it('two claims of one run are sibling claim spans in one trace', () => {
    const { tracing, spans } = captureTraces();
    const traceId = tracing.newTraceId() ?? '';

    for (const claimNumber of [1, 2]) {
      tracing
        .startClaim({ claim: claimFacts({ traceId, claimNumber }) })
        .end({ status: 'lease_lost', pullRequest: null, usage: null, usageState: null });
    }

    const claims = spansNamed({ spans: spans(), name: 'claim' });

    expect(claims.map((span) => metadataOf({ span, key: 'claimNumber' }))).toEqual([1, 2]);
    expect(claims.map((span) => span.spanContext().traceId)).toEqual([traceId, traceId]);
    expect(claims.map((span) => span.parentSpanContext?.spanId)).toEqual([
      REMOTE_ROOT_SPAN_ID,
      REMOTE_ROOT_SPAN_ID,
    ]);
  });

  it('end closes a session that is still open', () => {
    const { tracing, spans } = captureTraces();
    const claim = tracing.startClaim({
      claim: claimFacts({ traceId: tracing.newTraceId() ?? '' }),
    });

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.end({ status: 'worker_error', pullRequest: null, usage: null, usageState: null });

    const all = spans();
    const session = onlySpanNamed({ spans: all, name: 'session' });

    expect(all.map((span) => span.name).sort()).toEqual(['claim', 'session']);
    expect(all.every((span) => span.ended)).toBe(true);
    expect(metadataOf({ span: session, key: 'failure' })).toBeUndefined();
  });

  it('newTraceId returns 32 lowercase hex characters, a new one each call', () => {
    const { tracing } = captureTraces();
    const ids = Array.from({ length: TRACE_ID_SAMPLES }, () => tracing.newTraceId());

    expect(ids.every((id) => id !== null && TRACE_ID_FORMAT.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(TRACE_ID_SAMPLES);
  });
});
