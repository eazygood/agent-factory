import type { ReadableSpan } from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';

import type { TracedCheck } from '../../src/entities/run-tracing.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  captureTraces,
  checkTimes,
  claimFacts,
  onlySpanNamed,
  spansNamed,
} from '../support/trace-capture.ts';

const LEVEL_KEY = 'langfuse.observation.level';
const STATUS_MESSAGE_KEY = 'langfuse.observation.status_message';
const IS_APP_ROOT_KEY = 'langfuse.internal.is_app_root';

const levelOf = (span: ReadableSpan) => ({
  level: span.attributes[LEVEL_KEY],
  statusMessage: span.attributes[STATUS_MESSAGE_KEY],
});

const NO_LEVEL = { level: undefined, statusMessage: undefined };

const check = ({ name, outcome }: Pick<TracedCheck, 'name' | 'outcome'>): TracedCheck => ({
  name,
  ...checkTimes,
  exitCode: outcome === 'failed' ? 1 : 0,
  timedOut: false,
  outcome,
});

const startedClaim = () => {
  const capture = captureTraces();
  const claim = capture.tracing.startClaim({
    claim: claimFacts({ traceId: capture.tracing.newTraceId() ?? '' }),
  });

  return { ...capture, claim };
};

describe('claim trace levels', () => {
  it('marks the claim span as the root Langfuse lists the trace by', () => {
    const { claim, spans } = startedClaim();

    claim.end({ status: 'succeeded', pullRequest: null, usage: null, usageState: null });

    const claimSpan = onlySpanNamed({ spans: spans(), name: 'claim' });

    expect(claimSpan.attributes[IS_APP_ROOT_KEY]).toBe(true);
    expect(levelOf(claimSpan)).toEqual(NO_LEVEL);
  });

  it('a failed check and the session it failed are errors with fixed causes; passing ones carry no level', () => {
    const { claim, spans } = startedClaim();

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.recordCheck(check({ name: 'lint', outcome: 'passed' }));
    claim.recordCheck(check({ name: 'test', outcome: 'failed' }));
    claim.endSession({ failure: RUN_FAILURES.checkFailed({ name: 'test', exitCode: 1 }) });
    claim.startSession({ sessionNumber: 2, kind: 'repair' });
    claim.recordCheck(check({ name: 'build', outcome: 'not-run' }));
    claim.endSession({ failure: null });
    claim.end({ status: 'succeeded', pullRequest: null, usage: null, usageState: null });

    const all = spans();
    const [lint, test, build] = spansNamed({ spans: all, name: 'check' });
    const [failedSession, passedSession] = spansNamed({ spans: all, name: 'session' });

    expect(levelOf(test!)).toEqual({ level: 'ERROR', statusMessage: 'check_failed' });
    expect(levelOf(failedSession!)).toEqual({ level: 'ERROR', statusMessage: 'session_failed' });
    for (const span of [
      lint!,
      build!,
      passedSession!,
      onlySpanNamed({ spans: all, name: 'claim' }),
    ]) {
      expect(levelOf(span)).toEqual(NO_LEVEL);
    }
  });

  it('a lost lease marks the session it cut short and the claim', () => {
    const { claim, spans } = startedClaim();

    claim.startSession({ sessionNumber: 1, kind: 'first' });
    claim.end({ status: 'lease_lost', pullRequest: null, usage: null, usageState: null });

    const all = spans();
    const leaseLost = { level: 'ERROR', statusMessage: 'lease_lost' };

    expect(levelOf(onlySpanNamed({ spans: all, name: 'session' }))).toEqual(leaseLost);
    expect(levelOf(onlySpanNamed({ spans: all, name: 'claim' }))).toEqual(leaseLost);
  });

  it('a lost lease with no session open marks only the claim', () => {
    const { claim, spans } = startedClaim();

    claim.end({ status: 'lease_lost', pullRequest: null, usage: null, usageState: null });

    const all = spans();

    expect(all.map((span) => span.name)).toEqual(['claim']);
    expect(levelOf(all[0]!)).toEqual({ level: 'ERROR', statusMessage: 'lease_lost' });
  });
});
