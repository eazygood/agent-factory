import { MAX_AGENT_SESSIONS } from '../../../entities/run-constants.ts';
import type { Run } from '../../../entities/run.ts';
import type { RunFailureText } from '../../../entities/run-failures.ts';
import {
  sessionEndedMessage,
  sessionStartedMessage,
  type SessionKind,
} from '../../../entities/session-policy.ts';
import type { RunContext } from './context.ts';
import { recordEventWhileOwned } from './records.ts';
import * as runManager from '../../run-manager.ts';

// The next session's number, counted under the fence. Null when the lease is lost or the run has
// used every session; the fenced endRun that follows tells the two apart.
export const startNextSession = async ({ ctx }: { ctx: RunContext }): Promise<number | null> => {
  const run = await runManager.incrementSessionsFenced({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
    maxSessions: MAX_AGENT_SESSIONS,
  });

  return run?.sessionsStarted ?? null;
};

// The slot is counted before the reserve, so a session the budget refuses never ran and gives it
// back. False when the lease is lost, so nothing more may be written.
export const releaseUnstartedSession = async ({ ctx }: { ctx: RunContext }): Promise<boolean> => {
  const run = await runManager.releaseSessionFenced({
    db: ctx.db,
    runId: ctx.claim.run.id,
    workerId: ctx.workerId,
  });

  return run !== null;
};

// Null means the lease is lost and nothing was written, so the session must not go on.
export const recordSessionStarted = ({
  ctx,
  sessionNumber,
  kind,
}: {
  ctx: RunContext;
  sessionNumber: number;
  kind: SessionKind;
}): Promise<Run | null> =>
  recordEventWhileOwned({
    ctx,
    type: 'agent_session_started',
    message: sessionStartedMessage({ sessionNumber, kind }),
    payload: { sessionNumber, kind },
  });

// A RunFailureText is a fixed text, so it is safe on the timeline.
export const recordSessionEnded = ({
  ctx,
  sessionNumber,
  failure,
}: {
  ctx: RunContext;
  sessionNumber: number;
  failure: RunFailureText;
}): Promise<Run | null> =>
  recordEventWhileOwned({
    ctx,
    type: 'agent_session_ended',
    message: sessionEndedMessage({ sessionNumber, failure }),
    payload: { sessionNumber },
  });
