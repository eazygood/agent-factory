import type { Currency } from '@agent-factory/contracts';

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
  budget_reserved: null,
  budget_reserved_month: null,
  budget_limited_by: null,
};

// The first value wins, so a repo's cap changed mid-run cannot make the allowance, the stop
// message and the card disagree. The currency is stamped with the cap, and for the same reason: the
// cap is only a number in some currency. Both read the row as it was before this update.
export const snapshotRunCap = ({
  db,
  runId,
  workerId,
  cap,
  currency,
}: Lease & { cap: number; currency: Currency }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: {
      run_cap: db.raw('COALESCE(run_cap, ?)', [cap]),
      currency: db.raw('CASE WHEN run_cap IS NULL THEN ?::char(3) ELSE currency END', [currency]),
    },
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
      budget_reserved: reservation.reserved,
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
  charge,
}: Lease & { charge: number }): Promise<Run | null> => {
  const [row] = await db(DbTables.Runs)
    .where({ id: runId, status: 'running', worker_id: workerId })
    .whereNotNull('budget_reserved')
    .update({
      budget_charged: db.raw('budget_charged + ?', [charge]),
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
    .whereNotNull('budget_reserved')
    .update({
      budget_charged: db.raw('budget_charged + budget_reserved'),
      ...NO_RESERVATION,
    })
    .returning<RunRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};
