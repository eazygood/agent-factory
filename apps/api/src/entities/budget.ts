import type { RepoBudget } from '@agent-factory/contracts';

import type { ModelUsage } from './model-usage.ts';
import type { Repo } from './repo.ts';

export const DEFAULT_RUN_CAP = 2;
export const DEFAULT_MONTHLY_BUDGET = 25;
// Below this a session could not make a single model call, so a run or a month that has less
// left than this is treated as used up.
export const MIN_SESSION_RESERVATION = 0.25;

// The smallest amount the numeric(12, 6) money columns store.
const MONEY_UNIT = 0.000001;
// How far cutting a share to that scale can move it, once both sides are rounded to units.
const SCALE_CUT_UNITS = 1;

const BUDGET_MONTH_LENGTH = 'YYYY-MM'.length;

// The list is a value so the run row can parse the column with it; the migration keeps its own
// literals.
export const BUDGET_LIMITS = ['run_cap', 'repo_budget'] as const;

export type BudgetLimit = (typeof BUDGET_LIMITS)[number];

// `month` is `YYYY-MM` in UTC, the budget period the reservation was made in.
export type SessionReservation = {
  reserved: number;
  month: string;
  limitedBy: BudgetLimit;
};

export const effectiveRunCap = ({ runCap }: { runCap: number | null }): number =>
  runCap ?? DEFAULT_RUN_CAP;

export const effectiveMonthlyBudget = ({
  monthlyBudget,
}: {
  monthlyBudget: number | null;
}): number => monthlyBudget ?? DEFAULT_MONTHLY_BUDGET;

// The run's cap is split over the sessions it has left, so a failed first session cannot leave the
// repair sessions nothing. A share under the minimum is raised to it while the run still has it;
// null means the run has less than the minimum left or no session left to give a share to.
export const sessionShare = ({
  cap,
  charged,
  sessionNumber,
  maxSessions,
}: {
  cap: number;
  charged: number;
  sessionNumber: number;
  maxSessions: number;
}): number | null => {
  const sessionsLeft = maxSessions - sessionNumber + 1;
  const remaining = cap - charged;

  if (sessionsLeft < 1 || remaining < MIN_SESSION_RESERVATION) {
    return null;
  }

  return Math.max(remaining / sessionsLeft, Math.min(MIN_SESSION_RESERVATION, remaining));
};

// Whole money units, so binary float noise in a sum cannot tip a comparison made at the columns'
// scale: 0.35 - 0.1 is 0.24999999999999997, yet the database holds exactly 0.25 there.
const inMoneyUnits = ({ amount }: { amount: number }): number => Math.round(amount / MONEY_UNIT);

// The repo reserves less than the share only when its month has less left. The reserve cuts the
// share to the column's scale, which shows as up to one unit once both are rounded to units, so
// that much is not a limit.
export const reservationLimit = ({
  wanted,
  reserved,
}: {
  wanted: number;
  reserved: number;
}): BudgetLimit =>
  inMoneyUnits({ amount: wanted }) - inMoneyUnits({ amount: reserved }) > SCALE_CUT_UNITS
    ? 'repo_budget'
    : 'run_cap';

// What a settled session costs the run. A cost that is lost or unknown is charged at the whole
// reservation, and a session with an unreadable call at no less than it, so a hole in the usage
// never makes a session look cheaper than it was allowed to be.
export const sessionCharge = ({
  reserved,
  final,
}: {
  reserved: number;
  final: ModelUsage | null;
}): number => {
  if (final === null || final.cost === null) {
    return reserved;
  }

  if (final.unknownCalls > 0) {
    return Math.max(reserved, final.cost);
  }

  return final.cost;
};

export const currentBudgetMonth = ({ now }: { now: Date }): string =>
  now.toISOString().slice(0, BUDGET_MONTH_LENGTH);

type RepoBudgetFacts = Pick<
  Repo,
  'monthlyBudget' | 'budgetMonth' | 'budgetSpent' | 'budgetReserved' | 'currency'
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
  const monthlyBudget = effectiveMonthlyBudget({ monthlyBudget: repo.monthlyBudget });
  const isThisMonth = repo.budgetMonth === month;
  const spent = isThisMonth ? repo.budgetSpent : 0;
  const reserved = isThisMonth ? repo.budgetReserved : 0;
  const left = monthlyBudget - spent - reserved;

  return {
    monthlyBudget,
    spent,
    reserved,
    currency: repo.currency,
    usedUp: inMoneyUnits({ amount: left }) < inMoneyUnits({ amount: MIN_SESSION_RESERVATION }),
  };
};
