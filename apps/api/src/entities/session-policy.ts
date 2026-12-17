import type { RunFailureText } from './run-failures.ts';

// Why a session started: 'first' is the run's opening session, the rest follow a stop.
export type SessionKind = 'first' | 'restart' | 'retry' | 'repair';

const SESSION_START_REASONS: Record<SessionKind, string | null> = {
  first: null,
  restart: 'restart after the worker stopped',
  retry: 'retry after an agent failure',
  repair: 'repair after a failed check',
};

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
