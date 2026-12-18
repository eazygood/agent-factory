import type { ModelUsage } from './model-usage.ts';

export const DEFAULT_RUN_CAP_USD = 2;
export const DEFAULT_MONTHLY_BUDGET_USD = 25;
// Below this a session could not make a single model call, so a run or a month that has less
// left than this is treated as used up.
export const MIN_SESSION_RESERVATION_USD = 0.25;

// The smallest amount the numeric(12, 6) money columns store.
const MONEY_UNIT_USD = 0.000001;

const BUDGET_MONTH_LENGTH = 'YYYY-MM'.length;

// The list is a value so the run row can parse the column with it; the migration keeps its own
// literals.
export const BUDGET_LIMITS = ['run_cap', 'repo_budget'] as const;

export type BudgetLimit = (typeof BUDGET_LIMITS)[number];

// `month` is `YYYY-MM` in UTC, the budget period the reservation was made in.
export type SessionReservation = {
  reservedUsd: number;
  month: string;
  limitedBy: BudgetLimit;
};

export const effectiveRunCapUsd = ({ runCapUsd }: { runCapUsd: number | null }): number =>
  runCapUsd ?? DEFAULT_RUN_CAP_USD;

export const effectiveMonthlyBudgetUsd = ({
  monthlyBudgetUsd,
}: {
  monthlyBudgetUsd: number | null;
}): number => monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD;

// The run's cap is split over the sessions it has left, so a failed first session cannot leave the
// repair sessions nothing. A share under the minimum is raised to it while the run still has it;
// null means the run has less than the minimum left or no session left to give a share to.
export const sessionShareUsd = ({
  capUsd,
  chargedUsd,
  sessionNumber,
  maxSessions,
}: {
  capUsd: number;
  chargedUsd: number;
  sessionNumber: number;
  maxSessions: number;
}): number | null => {
  const sessionsLeft = maxSessions - sessionNumber + 1;
  const remainingUsd = capUsd - chargedUsd;

  if (sessionsLeft < 1 || remainingUsd < MIN_SESSION_RESERVATION_USD) {
    return null;
  }

  return Math.max(remainingUsd / sessionsLeft, Math.min(MIN_SESSION_RESERVATION_USD, remainingUsd));
};

// The repo reserves less than the share only when its month has less left. A difference within the
// column's scale is the share cut to that scale, not a limit.
export const reservationLimit = ({
  wantedUsd,
  reservedUsd,
}: {
  wantedUsd: number;
  reservedUsd: number;
}): BudgetLimit => (wantedUsd - reservedUsd >= MONEY_UNIT_USD ? 'repo_budget' : 'run_cap');

// What a settled session costs the run. A cost that is lost or unknown is charged at the whole
// reservation, and a session with an unreadable call at no less than it, so a hole in the usage
// never makes a session look cheaper than it was allowed to be.
export const sessionChargeUsd = ({
  reservedUsd,
  final,
}: {
  reservedUsd: number;
  final: ModelUsage | null;
}): number => {
  if (final === null || final.costUsd === null) {
    return reservedUsd;
  }

  if (final.unknownCalls > 0) {
    return Math.max(reservedUsd, final.costUsd);
  }

  return final.costUsd;
};

export const currentBudgetMonth = ({ now }: { now: Date }): string =>
  now.toISOString().slice(0, BUDGET_MONTH_LENGTH);
