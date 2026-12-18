import type { RunStatus } from '@agent-factory/contracts';

import type { SessionBrief } from './coding-agent.ts';
import type { CallUsage, ModelUsage, UsageState } from './model-usage.ts';
import type { RunFailureText } from './run-failures.ts';

// Every type here is a typed field, never a bag of strings: what a trace may carry is fixed by
// the allowlist (ids, numbers, fixed labels, check names, validated model ids), not by a caller.

// The one message every tracing fault logs; the error itself is never logged.
export const TRACING_FAILED = 'tracing failed';

export type TracedTokens = Omit<CallUsage, 'model'>;

export type MeteredCall = {
  startedAt: Date;
  endedAt: Date;
  // Normalized and checked against MODEL_ID, else null.
  model: string | null;
  // Null when the usage could not be read.
  tokens: TracedTokens | null;
  // Null for unknown usage or an unpriced model; never 0 for either.
  costUsd: number | null;
};

export type ClaimFacts = {
  traceId: string;
  runId: number;
  ticketId: number;
  repoOwner: string;
  repoName: string;
  issueNumber: number;
  workerId: string;
  claimNumber: number;
};

export type TracedCheck = {
  name: string;
  startedAt: Date;
  endedAt: Date;
  exitCode: number | null;
  timedOut: boolean;
  outcome: 'passed' | 'failed' | 'not-run';
};

export type ClaimOutcome = {
  status: RunStatus | 'lease_lost' | 'worker_error';
  pullRequest: { number: number; url: string } | null;
  usage: ModelUsage | null;
  usageState: UsageState | null;
};

// `recordModelCall` takes one argument so the model proxy can be handed it as its `onCall`.
export type ClaimTrace = {
  startSession: (input: { sessionNumber: number; kind: SessionBrief['kind'] }) => void;
  recordModelCall: (call: MeteredCall) => void;
  recordSessionUsage: (input: { usage: ModelUsage | null }) => void;
  endSession: (input: { failure: RunFailureText | null }) => void;
  recordCheck: (check: TracedCheck) => void;
  recordPublish: (input: {
    startedAt: Date;
    endedAt: Date;
    status: RunStatus | 'lease_lost';
  }) => void;
  end: (outcome: ClaimOutcome) => void;
};

export type RunTracingPort = {
  // Null when tracing is off.
  newTraceId: () => string | null;
  startClaim: (input: { claim: ClaimFacts }) => ClaimTrace;
  // Bounded in time, and never rejects.
  shutdown: () => Promise<void>;
};

const doNothing = (): void => undefined;

export const NO_CLAIM_TRACE: ClaimTrace = {
  startSession: doNothing,
  recordModelCall: doNothing,
  recordSessionUsage: doNothing,
  endSession: doNothing,
  recordCheck: doNothing,
  recordPublish: doNothing,
  end: doNothing,
};

const guarded =
  <Input>({ method, onError }: { method: (input: Input) => void; onError: () => void }) =>
  (input: Input): void => {
    try {
      method(input);
    } catch {
      onError();
    }
  };

// Tracing never changes a run: a throw from any method is reported through onError and swallowed.
export const guardedClaimTrace = ({
  trace,
  onError,
}: {
  trace: ClaimTrace;
  onError: () => void;
}): ClaimTrace => ({
  startSession: guarded({ method: trace.startSession, onError }),
  recordModelCall: guarded({ method: trace.recordModelCall, onError }),
  recordSessionUsage: guarded({ method: trace.recordSessionUsage, onError }),
  endSession: guarded({ method: trace.endSession, onError }),
  recordCheck: guarded({ method: trace.recordCheck, onError }),
  recordPublish: guarded({ method: trace.recordPublish, onError }),
  end: guarded({ method: trace.end, onError }),
});
