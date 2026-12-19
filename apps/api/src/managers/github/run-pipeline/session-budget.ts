import { sessionChargeUsd, type SessionReservation } from '../../../entities/budget.ts';
import type { ModelUsage } from '../../../entities/model-usage.ts';
import {
  MAX_AGENT_SESSIONS,
  SETTLE_ATTEMPTS,
  SETTLE_RETRY_DELAY_MS,
} from '../../../entities/run-constants.ts';
import { RUN_FAILURES, type RunFailureText } from '../../../entities/run-failures.ts';
import type { SessionClosed } from '../../../entities/run-ports.ts';
import * as budgetManager from '../../budget-manager.ts';
import { settle, type RunContext } from './context.ts';

export type BudgetStop = { failure: RunFailureText; endsRun: boolean };

type ReserveRefused = Extract<
  budgetManager.ReserveResult,
  { kind: 'run_cap_used' | 'repo_budget_used' }
>;

const budgetOf = ({ ctx }: { ctx: RunContext }) => ({
  db: ctx.db,
  runId: ctx.claim.run.id,
  workerId: ctx.workerId,
  repoId: ctx.claim.ticket.repoId,
});

export const reserveForSession = ({
  ctx,
  sessionNumber,
}: {
  ctx: RunContext;
  sessionNumber: number;
}): Promise<budgetManager.ReserveResult> =>
  budgetManager.reserveSession({ ...budgetOf({ ctx }), sessionNumber });

// A run or a repo with too little left for any session ends before the agent starts.
export const reserveStopOf = ({ refused }: { refused: ReserveRefused }): BudgetStop =>
  refused.kind === 'run_cap_used'
    ? { failure: RUN_FAILURES.runCapNoRoom({ capUsd: refused.capUsd }), endsRun: true }
    : { failure: RUN_FAILURES.repoBudgetUsedUp, endsRun: true };

// Never throws: it runs in a `finally`, where an error would hide the session's own result. A
// `final` of null is a session whose usage is unknown, which is charged its whole reservation.
// Only a throw is tried again: the settle is one transaction, and one that committed before its
// reply was lost matches nothing the second time. False means every attempt threw, so the
// reservation is still open and the caller must stop writing the run: the sweep settles it.
export const settleForSession = async ({
  ctx,
  reservation,
  final,
}: {
  ctx: RunContext;
  reservation: SessionReservation;
  final: ModelUsage | null;
}): Promise<boolean> => {
  const chargeUsd = sessionChargeUsd({ reservedUsd: reservation.reservedUsd, final });

  for (let attemptNumber = 1; attemptNumber <= SETTLE_ATTEMPTS; attemptNumber += 1) {
    // A false is a lost lease (the sweep charges the reservation) or a reservation an earlier
    // attempt already settled: nothing was written.
    const settled = await settle({
      ctx,
      what: 'budget settle',
      action: () => budgetManager.settleSession({ ...budgetOf({ ctx }), reservation, chargeUsd }),
    });

    if (settled.ok) {
      return true;
    }

    if (attemptNumber < SETTLE_ATTEMPTS) {
      await ctx.waitBeforeNextAttempt({ delayMs: SETTLE_RETRY_DELAY_MS, signal: ctx.signal });
    }
  }

  return false;
};

// A session is stopped only when the proxy refused one of its calls, whatever the agent reported:
// an agent cut off from the model usually exits with an error, which is not an ordinary one.
export const budgetStopOf = ({
  reservation,
  capUsd,
  closed,
  sessionNumber,
}: {
  reservation: SessionReservation;
  capUsd: number;
  closed: SessionClosed;
  sessionNumber: number;
}): BudgetStop | null => {
  if (closed.refusal === null) {
    return null;
  }

  if (closed.refusal === 'unpriced_model') {
    return { failure: RUN_FAILURES.unpricedModel, endsRun: true };
  }

  if (reservation.limitedBy === 'repo_budget') {
    return { failure: RUN_FAILURES.repoBudgetUsedUp, endsRun: true };
  }

  // Only its share of the run's cap is spent, so the next session may still have room.
  if (sessionNumber < MAX_AGENT_SESSIONS) {
    return { failure: RUN_FAILURES.sessionShareReached, endsRun: false };
  }

  return { failure: RUN_FAILURES.runCapReached({ capUsd }), endsRun: true };
};
