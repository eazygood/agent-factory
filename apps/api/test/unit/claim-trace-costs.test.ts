import { describe, expect, it } from 'vitest';

import type { UsageState } from '../../src/entities/model-usage.ts';
import type { ClaimOutcome, ClaimTrace } from '../../src/entities/run-tracing.ts';
import {
  PRICED_MODEL,
  captureTraces,
  claimFacts,
  metadataOf,
  onlySpanNamed,
  pricedCall,
  sessionUsage,
  traceMetadataOf,
} from '../support/trace-capture.ts';

const USAGE_DETAILS = 'langfuse.observation.usage_details';
const COST_DETAILS = 'langfuse.observation.cost_details';
const MODEL_NAME = 'langfuse.observation.model.name';
const RUN_COST_USD = 0.07;

const startedClaim = (): ReturnType<typeof captureTraces> & { claim: ClaimTrace } => {
  const capture = captureTraces();
  const claim = capture.tracing.startClaim({
    claim: claimFacts({ traceId: capture.tracing.newTraceId() ?? '' }),
  });

  claim.startSession({ sessionNumber: 1, kind: 'first' });

  return { ...capture, claim };
};

const sessionAfter = ({ record }: { record: (claim: ClaimTrace) => void }) => {
  const { claim, spans } = startedClaim();

  record(claim);
  claim.endSession({ failure: null });

  return onlySpanNamed({ spans: spans(), name: 'session' });
};

const callAfter = ({ record }: { record: (claim: ClaimTrace) => void }) => {
  const { claim, spans } = startedClaim();

  record(claim);

  return onlySpanNamed({ spans: spans(), name: 'model call' });
};

const claimEndedWith = ({
  status,
  usageState,
}: {
  status: ClaimOutcome['status'];
  usageState: UsageState | null;
}) => {
  const { claim, spans } = startedClaim();

  claim.end({
    status,
    pullRequest: null,
    usage: sessionUsage({ costUsd: RUN_COST_USD }),
    usageState,
  });

  return onlySpanNamed({ spans: spans(), name: 'claim' });
};

describe('claim trace costs', () => {
  it('a priced call carries tokens, the model and its cost', () => {
    const call = callAfter({ record: (claim) => claim.recordModelCall(pricedCall()) });

    expect(JSON.parse(String(call.attributes[USAGE_DETAILS]))).toEqual({
      input: 10,
      output: 5,
      cache_creation_5m_input_tokens: 1,
      cache_creation_1h_input_tokens: 2,
      cache_read_input_tokens: 3,
    });
    expect(JSON.parse(String(call.attributes[COST_DETAILS]))).toEqual({ total: 0.0123 });
    expect(call.attributes[MODEL_NAME]).toBe(PRICED_MODEL);
    expect(call.attributes['langfuse.observation.type']).toBe('generation');
  });

  it('an unknown-price call carries no model name and no cost', () => {
    const call = callAfter({
      record: (claim) =>
        claim.recordModelCall({ ...pricedCall(), model: 'some-model', costUsd: null }),
    });

    expect(call.attributes[MODEL_NAME]).toBeUndefined();
    expect(call.attributes[COST_DETAILS]).toBeUndefined();
    expect(metadataOf({ span: call, key: 'model' })).toBe('some-model');
    expect(metadataOf({ span: call, key: 'cost' })).toBe('unknown');
    expect(call.attributes[USAGE_DETAILS]).toBeDefined();
  });

  it('a call whose usage was not read carries neither usage nor cost', () => {
    const call = callAfter({
      record: (claim) =>
        claim.recordModelCall({ ...pricedCall(), model: null, tokens: null, costUsd: null }),
    });

    expect(call.attributes[USAGE_DETAILS]).toBeUndefined();
    expect(call.attributes[COST_DETAILS]).toBeUndefined();
    expect(metadataOf({ span: call, key: 'usage' })).toBe('unknown');
  });

  it('session totals are metadata, never a cost field', () => {
    const session = sessionAfter({
      record: (claim) => claim.recordSessionUsage({ usage: sessionUsage({ costUsd: 0.05 }) }),
    });

    expect(metadataOf({ span: session, key: 'costUsd' })).toBe(0.05);
    expect(metadataOf({ span: session, key: 'modelCalls' })).toBe(2);
    expect(metadataOf({ span: session, key: 'costIncomplete' })).toBe(false);
    expect(session.attributes[COST_DETAILS]).toBeUndefined();
  });

  it('a session with an unknown call is marked cost incomplete', () => {
    const session = sessionAfter({
      record: (claim) => claim.recordSessionUsage({ usage: sessionUsage({ unknownCalls: 1 }) }),
    });

    expect(metadataOf({ span: session, key: 'costIncomplete' })).toBe(true);
  });

  it('a session whose final usage was lost is marked cost incomplete', () => {
    const session = sessionAfter({
      record: (claim) => claim.recordSessionUsage({ usage: null }),
    });

    expect(metadataOf({ span: session, key: 'costIncomplete' })).toBe(true);
    expect(metadataOf({ span: session, key: 'costUsd' })).toBeUndefined();
  });

  it('the trace is cost incomplete unless the run is exact', () => {
    const atLeast = claimEndedWith({ status: 'failed', usageState: 'at_least' });
    const exact = claimEndedWith({ status: 'succeeded', usageState: 'exact' });
    const leaseLost = claimEndedWith({ status: 'lease_lost', usageState: null });

    expect(traceMetadataOf({ span: atLeast, key: 'costIncomplete' })).toBe(true);
    expect(traceMetadataOf({ span: exact, key: 'costIncomplete' })).toBe(false);
    expect(traceMetadataOf({ span: exact, key: 'costUsd' })).toBe(RUN_COST_USD);
    expect(exact.attributes[COST_DETAILS]).toBeUndefined();
    expect(traceMetadataOf({ span: leaseLost, key: 'costIncomplete' })).toBe(true);
  });
});
