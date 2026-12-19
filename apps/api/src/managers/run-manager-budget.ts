import type { Knex } from 'knex';

import type { SessionReservation } from '../entities/budget.ts';
import type { Run } from '../entities/run.ts';
import * as runBudgetRepository from '../repositories/run-budget-repository.ts';

type Lease = { db: Knex; runId: number; workerId: string };

// Fenced like the other lease writes: null means this worker no longer owns a running run, or, for
// `recordCharge`, that the reservation was already settled. They run inside the caller's
// transaction, next to the write on the repo's counters.
export const snapshotRunCap = ({
  db,
  runId,
  workerId,
  capUsd,
}: Lease & { capUsd: number }): Promise<Run | null> =>
  runBudgetRepository.snapshotRunCap({ db, runId, workerId, capUsd });

export const recordReservation = ({
  db,
  runId,
  workerId,
  reservation,
}: Lease & { reservation: SessionReservation }): Promise<Run | null> =>
  runBudgetRepository.recordReservation({ db, runId, workerId, reservation });

export const recordCharge = ({
  db,
  runId,
  workerId,
  chargeUsd,
}: Lease & { chargeUsd: number }): Promise<Run | null> =>
  runBudgetRepository.recordCharge({ db, runId, workerId, chargeUsd });

// Not fenced: the lease sweep settles for a worker that is gone. Null when no reservation was open.
export const chargeExpiredReservation = ({
  db,
  runId,
}: {
  db: Knex;
  runId: number;
}): Promise<Run | null> => runBudgetRepository.chargeExpiredReservation({ db, runId });
