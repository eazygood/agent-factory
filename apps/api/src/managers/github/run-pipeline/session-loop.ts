import type { FailedCheck, SessionBrief } from '../../../entities/coding-agent.ts';
import { FIRST_CLAIM_NUMBER } from '../../../entities/run-constants.ts';
import { RUN_FAILURES, type RunFailureText } from '../../../entities/run-failures.ts';
import { finishUnchanged } from './check-findings.ts';
import { halted, proceed, type RunContext, type Step } from './context.ts';
import { withRefusedNote } from './gate-guard.ts';
import { endRun } from './records.ts';
import { recordSessionEnded, startNextSession } from './session-records.ts';
import { runSession, stopped, type SessionInput, type TestedChange } from './agent-session.ts';

export type { TestedChange } from './agent-session.ts';

type NextSession = { sessionNumber: number; brief: SessionBrief; previousPatch: string | null };

const firstBrief = ({ ctx }: { ctx: RunContext }): SessionBrief =>
  ctx.claim.run.claimCount > FIRST_CLAIM_NUMBER
    ? { kind: 'restart', previousFailure: null, failedCheck: null }
    : { kind: 'first', previousFailure: null, failedCheck: null };

// A RunFailureText is a fixed text, so it may sit in the trusted part of the prompt.
const briefAfter = ({
  failure,
  failedCheck,
}: {
  failure: RunFailureText;
  failedCheck: FailedCheck | null;
}): SessionBrief =>
  failedCheck === null
    ? { kind: 'retry', previousFailure: failure, failedCheck: null }
    : { kind: 'repair', previousFailure: failure, failedCheck };

const runSessionsFrom = async ({
  ctx,
  agent,
  prepared,
  next,
}: SessionInput & { next: NextSession }): Promise<Step<TestedChange>> => {
  if (ctx.signal.aborted) {
    return stopped({ ctx });
  }

  const { sessionNumber, brief, previousPatch } = next;

  ctx.trace.startSession({ sessionNumber, kind: brief.kind });

  // A session that ends the run is left open: the claim's end closes it.
  const session = await runSession({
    ctx,
    agent,
    prepared,
    brief,
    previousPatch,
    sessionNumber,
  });

  if (!session.ok) {
    return session;
  }

  if (session.value.kind === 'explained') {
    ctx.trace.endSession({ failure: null });

    return finishUnchanged({ ctx });
  }

  if (session.value.kind === 'tested') {
    ctx.trace.endSession({ failure: null });

    return proceed(session.value.change);
  }

  const { failure, failedCheck, patch } = session.value;

  ctx.trace.endSession({ failure });

  if (!(await recordSessionEnded({ ctx, sessionNumber, failure }))) {
    return halted({ run: null });
  }

  const nextNumber = await startNextSession({ ctx });

  // endRun is fenced too, so a lost lease writes nothing here either.
  if (nextNumber === null) {
    return endRun({ ctx, message: withRefusedNote({ ctx, message: RUN_FAILURES.gaveUp }) });
  }

  // A session that exported nothing leaves the last patch as it was.
  return runSessionsFrom({
    ctx,
    agent,
    prepared,
    next: {
      sessionNumber: nextNumber,
      brief: briefAfter({ failure, failedCheck }),
      previousPatch: patch ?? previousPatch,
    },
  });
};

// Up to MAX_AGENT_SESSIONS sessions across every claim of the run. A failed check or a known
// agent failure starts another session; anything else ends the run. The claim already counted
// this claim's first session, so it starts at the run's count.
export const runSessionLoop = ({
  ctx,
  agent,
  prepared,
}: SessionInput): Promise<Step<TestedChange>> =>
  runSessionsFrom({
    ctx,
    agent,
    prepared,
    next: {
      sessionNumber: ctx.claim.run.sessionsStarted,
      brief: firstBrief({ ctx }),
      previousPatch: prepared.startingPatch,
    },
  });
