import type { RepoBudget } from '@agent-factory/contracts';

import type { ModelUsage } from './model-usage.ts';
import type { Repo } from './repo.ts';

export const DEFAULT_RUN_CAP_USD = 2;
export const DEFAULT_MONTHLY_BUDGET_USD = 25;
// Below this a session could not make a single model call, so a run or a month that has less
// left than this is treated as used up.
export const MIN_SESSION_RESERVATION_USD = 0.25;

// The smallest amount the numeric(12, 6) money columns store.
const MONEY_UNIT_USD = 0.000001;
// How far cutting a share to that scale can move it, once both sides are rounded to units.
const SCALE_CUT_UNITS = 1;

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

// Whole money units, so binary float noise in a sum cannot tip a comparison made at the columns'
// scale: 0.35 - 0.1 is 0.24999999999999997, yet the database holds exactly 0.25 there.
const inMoneyUnits = ({ usd }: { usd: number }): number => Math.round(usd / MONEY_UNIT_USD);

// The repo reserves less than the share only when its month has less left. The reserve cuts the
// share to the column's scale, which shows as up to one unit once both are rounded to units, so
// that much is not a limit.
export const reservationLimit = ({
  wantedUsd,
  reservedUsd,
}: {
  wantedUsd: number;
  reservedUsd: number;
}): BudgetLimit =>
  inMoneyUnits({ usd: wantedUsd }) - inMoneyUnits({ usd: reservedUsd }) > SCALE_CUT_UNITS
    ? 'repo_budget'
    : 'run_cap';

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

type RepoBudgetFacts = Pick<
  Repo,
  'monthlyBudgetUsd' | 'budgetMonth' | 'budgetSpentUsd' | 'budgetReservedUsd'
>;

// The counters are rolled over lazily, by the next reserve, so a repo that last reserved in an
// earlier month still holds that month's totals; this month's are then zero. `month` is for
// display and comes from the API's clock: the reserve uses the database's, and the two can differ
// for the seconds around a month's end.
export const repoBudgetView = ({
  repo,
  month,
}: {
  repo: RepoBudgetFacts;
  month: string;
}): RepoBudget => {
  const monthlyBudgetUsd = effectiveMonthlyBudgetUsd({ monthlyBudgetUsd: repo.monthlyBudgetUsd });
  const isThisMonth = repo.budgetMonth === month;
  const spentUsd = isThisMonth ? repo.budgetSpentUsd : 0;
  const reservedUsd = isThisMonth ? repo.budgetReservedUsd : 0;
  const leftUsd = monthlyBudgetUsd - spentUsd - reservedUsd;

  return {
    monthlyBudgetUsd,
    spentUsd,
    reservedUsd,
    usedUp: inMoneyUnits({ usd: leftUsd }) < inMoneyUnits({ usd: MIN_SESSION_RESERVATION_USD }),
  };
};
