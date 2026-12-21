import { describe, expect, it } from 'vitest';

import { currentBudgetMonth, MIN_SESSION_RESERVATION } from '../../src/entities/budget.ts';
import * as budgetManager from '../../src/managers/budget-manager.ts';
import { readBudget, setRunCharged, startBudgetRun } from '../support/budget-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { OTHER_WORKER } from '../support/run-lease-fixtures.ts';

const FIRST_SESSION = 1;
const DEFAULT_CAP = 2;
const THIRD_OF_DEFAULT_CAP = 0.6667;
const SHARE_PRECISION_DIGITS = 4;
const NEARLY_SPENT = 24.5;
const REMAINDER = 0.5;
const TOO_LITTLE_LEFT = 24.8;
const CHARGED_BEFORE = 1.9;
const SMALL_BUDGET = 0.9;

describe('reserveSession', () => {
  const db = useMigratedDatabase();
  const month = currentBudgetMonth({ now: new Date() });

  const reserve = ({
    run,
    workerId = run.workerId,
  }: {
    run: { runId: number; workerId: string; repoId: number };
    workerId?: string;
  }) =>
    budgetManager.reserveSession({
      db,
      runId: run.runId,
      workerId,
      repoId: run.repoId,
      sessionNumber: FIRST_SESSION,
    });

  it("reserves the first session's share", async () => {
    const run = await startBudgetRun({ db });

    const result = await reserve({ run });

    expect(result).toMatchObject({ kind: 'reserved', cap: DEFAULT_CAP });
    if (result.kind !== 'reserved') {
      throw new Error('Expected a reservation');
    }
    expect(result.reservation.reserved).toBeCloseTo(THIRD_OF_DEFAULT_CAP, SHARE_PRECISION_DIGITS);
    expect(result.reservation).toMatchObject({ limitedBy: 'run_cap', month });

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toEqual({
      cap: DEFAULT_CAP,
      charged: 0,
      reservation: result.reservation,
    });
    expect(repo).toMatchObject({
      budgetMonth: month,
      budgetSpent: 0,
      budgetReserved: result.reservation.reserved,
    });
  });

  it('reserves the repo remainder and marks it limited by the repo budget', async () => {
    const run = await startBudgetRun({
      db,
      repoColumns: { budget_month: month, budget_spent: NEARLY_SPENT },
    });

    const result = await reserve({ run });

    expect(result).toMatchObject({
      kind: 'reserved',
      reservation: { reserved: REMAINDER, limitedBy: 'repo_budget', month },
    });
  });

  it('run_cap_used once the run has charged its cap', async () => {
    const run = await startBudgetRun({ db });

    await setRunCharged({ db, runId: run.runId, charged: CHARGED_BEFORE });

    expect(await reserve({ run })).toEqual({ kind: 'run_cap_used', cap: DEFAULT_CAP });
    expect((await readBudget({ db, ...run })).repo).toMatchObject({
      budgetMonth: null,
      budgetReserved: 0,
    });
  });

  it('repo_budget_used leaves the run unreserved', async () => {
    const run = await startBudgetRun({
      db,
      repoColumns: { budget_month: month, budget_spent: TOO_LITTLE_LEFT },
    });

    expect(await reserve({ run })).toEqual({ kind: 'repo_budget_used' });

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget.reservation).toBeNull();
    expect(repo).toMatchObject({ budgetSpent: TOO_LITTLE_LEFT, budgetReserved: 0 });
  });

  it('lease_lost writes nothing to the repo', async () => {
    const run = await startBudgetRun({ db });

    expect(await reserve({ run, workerId: OTHER_WORKER })).toEqual({ kind: 'lease_lost' });

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(runBudget).toEqual({ cap: null, charged: 0, reservation: null });
    expect(repo).toMatchObject({ budgetMonth: null, budgetSpent: 0, budgetReserved: 0 });
  });

  it('refuses to reserve over a reservation that is still open', async () => {
    const run = await startBudgetRun({ db });
    const first = await reserve({ run });

    await expect(reserve({ run })).rejects.toThrow(`Run ${run.runId} already has a reservation`);

    const { run: runBudget, repo } = await readBudget({ db, ...run });

    expect(first.kind).toBe('reserved');
    expect(runBudget.reservation).toEqual(first.kind === 'reserved' ? first.reservation : null);
    expect(repo.budgetReserved).toBe(runBudget.reservation?.reserved);
  });

  it('two runs at once cannot exceed the repo budget', async () => {
    const first = await startBudgetRun({
      db,
      number: 1,
      workerId: 'worker-1',
      repoColumns: { monthly_budget: SMALL_BUDGET },
    });
    const second = await startBudgetRun({ db, number: 2, workerId: 'worker-2' });

    const results = await Promise.all([reserve({ run: first }), reserve({ run: second })]);

    expect(results.map(({ kind }) => kind).sort()).toEqual(['repo_budget_used', 'reserved']);

    const { repo } = await readBudget({ db, ...first });
    const reserved = results.find((result) => result.kind === 'reserved');

    expect(repo.budgetReserved).toBe(
      reserved?.kind === 'reserved' ? reserved.reservation.reserved : null,
    );
    expect(SMALL_BUDGET - repo.budgetReserved).toBeLessThan(MIN_SESSION_RESERVATION);
  });
});
