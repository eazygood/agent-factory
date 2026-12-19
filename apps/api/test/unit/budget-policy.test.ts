import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  currentBudgetMonth,
  DEFAULT_MONTHLY_BUDGET_USD,
  DEFAULT_RUN_CAP_USD,
  effectiveMonthlyBudgetUsd,
  effectiveRunCapUsd,
  MIN_SESSION_RESERVATION_USD,
  reservationLimit,
  sessionChargeUsd,
  sessionShareUsd,
} from '../../src/entities/budget.ts';
import { EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import { RUN_FAILURES, type RunFailureText } from '../../src/entities/run-failures.ts';

const usage = (overrides: Partial<ModelUsage>): ModelUsage => ({ ...EMPTY_USAGE, ...overrides });

describe('the defaults', () => {
  it('are $2 a run, $25 a month and a $0.25 minimum reservation', () => {
    expect(DEFAULT_RUN_CAP_USD).toBe(2);
    expect(DEFAULT_MONTHLY_BUDGET_USD).toBe(25);
    expect(MIN_SESSION_RESERVATION_USD).toBe(0.25);
  });
});

describe('effectiveRunCapUsd', () => {
  it('falls back to the default when the repository sets none', () => {
    expect(effectiveRunCapUsd({ runCapUsd: null })).toBe(DEFAULT_RUN_CAP_USD);
  });
  it("uses the repository's own cap", () => {
    expect(effectiveRunCapUsd({ runCapUsd: 5 })).toBe(5);
  });
});

describe('effectiveMonthlyBudgetUsd', () => {
  it('falls back to the default when the repository sets none', () => {
    expect(effectiveMonthlyBudgetUsd({ monthlyBudgetUsd: null })).toBe(DEFAULT_MONTHLY_BUDGET_USD);
  });
  it("uses the repository's own budget", () => {
    expect(effectiveMonthlyBudgetUsd({ monthlyBudgetUsd: 100 })).toBe(100);
  });
});

describe('sessionShareUsd', () => {
  it('splits a $2 cap across three sessions', () => {
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 0, sessionNumber: 1, maxSessions: 3 }),
    ).toBeCloseTo(0.6667, 4);
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 0.6, sessionNumber: 2, maxSessions: 3 }),
    ).toBeCloseTo(0.7, 4);
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 1.3, sessionNumber: 3, maxSessions: 3 }),
    ).toBeCloseTo(0.7, 4);
  });
  it('raises a share below the minimum to the minimum while the run has it', () => {
    expect(sessionShareUsd({ capUsd: 2, chargedUsd: 1.6, sessionNumber: 1, maxSessions: 3 })).toBe(
      0.25,
    );
  });
  it('is null once the remaining cap is below the minimum', () => {
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 1.8, sessionNumber: 3, maxSessions: 3 }),
    ).toBeNull();
  });
  it('is null once the run has charged more than its cap', () => {
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 2.4, sessionNumber: 2, maxSessions: 3 }),
    ).toBeNull();
  });
  it('gives the last session everything that is left', () => {
    expect(sessionShareUsd({ capUsd: 2, chargedUsd: 1, sessionNumber: 3, maxSessions: 3 })).toBe(1);
  });
  it('lets a remaining cap of exactly the minimum start a session', () => {
    expect(sessionShareUsd({ capUsd: 2, chargedUsd: 1.75, sessionNumber: 3, maxSessions: 3 })).toBe(
      0.25,
    );
  });
});

describe('sessionShareUsd past the last session', () => {
  it('is null instead of a share over a zero or negative count of sessions left', () => {
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 0, sessionNumber: 4, maxSessions: 3 }),
    ).toBeNull();
    expect(
      sessionShareUsd({ capUsd: 2, chargedUsd: 0, sessionNumber: 5, maxSessions: 3 }),
    ).toBeNull();
  });
});

describe('reservationLimit', () => {
  it('is the run cap when the whole wanted share was reserved', () => {
    expect(reservationLimit({ wantedUsd: 0.67, reservedUsd: 0.67 })).toBe('run_cap');
  });
  it('is the run cap when only the column scale cut the share', () => {
    expect(reservationLimit({ wantedUsd: 2 / 3, reservedUsd: 0.666666 })).toBe('run_cap');
  });
  it('is the repo budget when less than the share was left', () => {
    expect(reservationLimit({ wantedUsd: 0.67, reservedUsd: 0.5 })).toBe('repo_budget');
  });
  it('reads one money unit apart as the run cap whichever way float noise falls', () => {
    // In floats 0.250002 - 0.250001 is just over one unit and 0.250001 - 0.25 just under.
    expect(reservationLimit({ wantedUsd: 0.250002, reservedUsd: 0.250001 })).toBe('run_cap');
    expect(reservationLimit({ wantedUsd: 0.250001, reservedUsd: 0.25 })).toBe('run_cap');
  });
  it('is the repo budget from two money units apart', () => {
    expect(reservationLimit({ wantedUsd: 0.250002, reservedUsd: 0.25 })).toBe('repo_budget');
  });
});

describe('sessionChargeUsd', () => {
  it('charges the known final cost', () => {
    expect(sessionChargeUsd({ reservedUsd: 0.67, final: usage({ costUsd: 0.05 }) })).toBe(0.05);
  });
  it('charges the reservation when the final is lost', () => {
    expect(sessionChargeUsd({ reservedUsd: 0.67, final: null })).toBe(0.67);
  });
  it('charges the reservation when the cost is unknown', () => {
    expect(sessionChargeUsd({ reservedUsd: 0.67, final: usage({ costUsd: null }) })).toBe(0.67);
  });
  it('charges at least the reservation when a call was unreadable', () => {
    expect(
      sessionChargeUsd({ reservedUsd: 0.67, final: usage({ costUsd: 0.1, unknownCalls: 1 }) }),
    ).toBe(0.67);
    expect(
      sessionChargeUsd({ reservedUsd: 0.67, final: usage({ costUsd: 0.9, unknownCalls: 1 }) }),
    ).toBe(0.9);
  });
  it('charges an overshoot in full', () => {
    expect(sessionChargeUsd({ reservedUsd: 0.67, final: usage({ costUsd: 0.71 }) })).toBe(0.71);
  });
});

describe('the budget failure messages', () => {
  it('formats the run cap message', () => {
    expect(RUN_FAILURES.runCapReached({ capUsd: 2 })).toBe(
      'The run reached its $2.00 spending limit',
    );
  });
  it('rounds the cap to cents', () => {
    expect(RUN_FAILURES.runCapReached({ capUsd: 1.5 })).toBe(
      'The run reached its $1.50 spending limit',
    );
  });
  it('formats the message for a run whose cap leaves no room for a session', () => {
    expect(RUN_FAILURES.runCapNoRoom({ capUsd: 0.3 })).toBe(
      "Too little of the run's $0.30 spending limit is left for another session",
    );
  });
  it('words the fixed messages', () => {
    expect(RUN_FAILURES.repoBudgetUsedUp).toBe("The repository's monthly budget is used up");
    expect(RUN_FAILURES.unpricedModel).toBe(
      "The agent's model has no price, so its cost can't be counted",
    );
    expect(RUN_FAILURES.sessionShareReached).toBe(
      "The session reached its share of the run's spending limit",
    );
  });
  it('are all accepted as failure text', () => {
    expectTypeOf(RUN_FAILURES.runCapReached({ capUsd: 2 })).toExtend<RunFailureText>();
    expectTypeOf(RUN_FAILURES.runCapNoRoom({ capUsd: 2 })).toExtend<RunFailureText>();
    expectTypeOf(RUN_FAILURES.repoBudgetUsedUp).toExtend<RunFailureText>();
    expectTypeOf(RUN_FAILURES.unpricedModel).toExtend<RunFailureText>();
    expectTypeOf(RUN_FAILURES.sessionShareReached).toExtend<RunFailureText>();
  });
});

describe('currentBudgetMonth', () => {
  it('names the UTC month', () => {
    expect(currentBudgetMonth({ now: new Date('2026-12-31T23:59:59Z') })).toBe('2026-12');
  });
  it('rolls over at midnight UTC, whatever the local zone', () => {
    expect(currentBudgetMonth({ now: new Date('2027-01-01T00:00:00Z') })).toBe('2027-01');
    expect(currentBudgetMonth({ now: new Date('2026-12-31T23:59:59.999Z') })).toBe('2026-12');
  });
  it('pads a single-digit month', () => {
    expect(currentBudgetMonth({ now: new Date('2026-03-05T12:00:00Z') })).toBe('2026-03');
  });
});
