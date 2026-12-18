import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { SessionReservation } from '../entities/budget.ts';
import type { Run } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { updateOwned } from './run-fenced-update.ts';
import type { Lease } from './run-fenced-update.ts';
import { reverseTransform } from './run-row.ts';
import type { RunRow } from './run-row.ts';

// The three columns of an open reservation are all set or all null, which a check keeps.
const NO_RESERVATION = {
  budget_reserved_usd: null,
  budget_reserved_month: null,
  budget_limited_by: null,
};

// The first value wins, so a repo's cap changed mid-run cannot make the allowance, the stop
// message and the card disagree.
export const snapshotRunCap = ({
  db,
  runId,
  workerId,
  capUsd,
}: Lease & { capUsd: number }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { run_cap_usd: db.raw('COALESCE(run_cap_usd, ?)', [capUsd]) },
  });

export const recordReservation = ({
  db,
  runId,
  workerId,
  reservation,
}: Lease & { reservation: SessionReservation }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: {
      budget_reserved_usd: reservation.reservedUsd,
      budget_reserved_month: reservation.month,
      budget_limited_by: reservation.limitedBy,
    },
  });

// The sum is taken by the database, so two writes cannot lose one another's charge. It matches only
// while the reservation is open, so a settle retried after a commit whose reply was lost matches
// nothing and charges nothing.
export const recordCharge = async ({
  db,
  runId,
  workerId,
  chargeUsd,
}: Lease & { chargeUsd: number }): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running', worker_id: workerId })
    .whereNotNull('budget_reserved_usd')
    .update({
      budget_charged_usd: db.raw('budget_charged_usd + ?', [chargeUsd]),
      ...NO_RESERVATION,
    })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// The one budget write that is not fenced on the worker: the lease sweep calls it for a run whose
// worker is gone and cannot settle. Matching only while a reservation is open keeps a settle that
// raced it from being charged twice.
export const chargeExpiredReservation = async ({
  db,
  runId,
}: {
  db: DbExecutor;
  runId: number;
}): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running' })
    .whereNotNull('budget_reserved_usd')
    .update({
      budget_charged_usd: db.raw('budget_charged_usd + budget_reserved_usd'),
      ...NO_RESERVATION,
    })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
