import { RUN_FAILURES, type RunFailureText } from './run-failures.ts';

// Why a session started: 'first' is the run's opening session, the rest follow a stop.
export type SessionKind = 'first' | 'restart' | 'retry' | 'repair';

const SESSION_START_REASONS: Record<SessionKind, string | null> = {
  first: null,
  restart: 'restart after the worker stopped',
  retry: 'retry after an agent failure',
  repair: 'repair after a failed check',
};

const RETRYABLE_AGENT_FAILURES: readonly RunFailureText[] = [
  RUN_FAILURES.agentError,
  RUN_FAILURES.agentLimit,
  RUN_FAILURES.nothingChanged,
];

// Only the agent's own failures are retried. A check failure is never recognised from its text:
// the pipeline knows it from the typed check result and repairs it instead.
export const isRetryableAgentFailure = ({ failure }: { failure: RunFailureText }): boolean =>
  RETRYABLE_AGENT_FAILURES.includes(failure);

export const sessionStartedMessage = ({
  sessionNumber,
  kind,
}: {
  sessionNumber: number;
  kind: SessionKind;
}): string => {
  const reason = SESSION_START_REASONS[kind];

  if (reason === null) {
    return `Agent session ${sessionNumber}`;
  }

  return `Agent session ${sessionNumber} · ${reason}`;
};

// A RunFailureText is a fixed text, so it is safe on the timeline.
export const sessionEndedMessage = ({
  sessionNumber,
  failure,
}: {
  sessionNumber: number;
  failure: RunFailureText;
}): string => `Agent session ${sessionNumber} ended: ${failure}`;
