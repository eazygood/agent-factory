import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { effectiveRunCap, reservationLimit, sessionShare } from '../entities/budget.ts';
import type { SessionReservation } from '../entities/budget.ts';
import { assertSameCurrency } from '../entities/currency.ts';
import { PRICE_CURRENCY } from '../entities/model-prices.ts';
import type { Run } from '../entities/run.ts';
import { MAX_AGENT_SESSIONS } from '../entities/run-constants.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';

export type ReserveResult =
  | { kind: 'reserved'; reservation: SessionReservation; cap: number }
  | { kind: 'run_cap_used'; cap: number }
  | { kind: 'repo_budget_used' }
  | { kind: 'lease_lost' };

type Lease = { runId: number; workerId: string };

// Thrown inside the transaction so the repo's counters roll back with the failed run write.
class LeaseLostDuringReserve extends Error {}

const reserveInTransaction = async ({
  db,
  runId,
  workerId,
  repoId,
  sessionNumber,
}: Lease & {
  db: Knex.Transaction;
  repoId: number;
  sessionNumber: number;
}): Promise<ReserveResult> => {
  const repo = await repoManager.findOne({ db, repoId });

  if (!repo) {
    throw new Error(`Repo ${repoId} for run ${runId} is missing`);
  }

  const run = await runManager.snapshotRunCap({
    db,
    runId,
    workerId,
    cap: effectiveRunCap({ runCap: repo.runCap }),
    currency: repo.currency,
  });

  if (!run) {
    return { kind: 'lease_lost' };
  }

  assertSameCurrency({
    runId,
    currencies: { run: run.currency, repo: repo.currency, price: PRICE_CURRENCY },
  });

  // Overwriting an open reservation would orphan its share of the repo's counters for good.
  if (run.budget.reservation) {
    throw new Error(`Run ${runId} already has a reservation`);
  }

  const { cap, charged } = run.budget;

  if (cap === null) {
    throw new Error(`Run ${runId} has no cap after its snapshot`);
  }

  const wanted = sessionShare({
    cap,
    charged,
    sessionNumber,
    maxSessions: MAX_AGENT_SESSIONS,
  });

  if (wanted === null) {
    return { kind: 'run_cap_used', cap };
  }

  const reserved = await repoManager.reserveBudget({ db, repoId, wanted });

  if (!reserved) {
    return { kind: 'repo_budget_used' };
  }

  const reservation: SessionReservation = {
    reserved: reserved.reserved,
    month: reserved.month,
    limitedBy: reservationLimit({ wanted, reserved: reserved.reserved }),
  };

  if (!(await runManager.recordReservation({ db, runId, workerId, reservation }))) {
    throw new LeaseLostDuringReserve();
  }

  return { kind: 'reserved', reservation, cap };
};

// Sizes the next session's allowance and takes it from the repo's month in one transaction, so the
// run's reservation and the repo's counters always agree, and two runs cannot both take what only
// one of them can have. The run row is locked first and the repo row second, as in every settle.
export const reserveSession = async ({
  db,
  runId,
  workerId,
  repoId,
  sessionNumber,
}: Lease & { db: Knex; repoId: number; sessionNumber: number }): Promise<ReserveResult> => {
  try {
    return await withTransaction({
      db,
      callback: (trx) => reserveInTransaction({ db: trx, runId, workerId, repoId, sessionNumber }),
    });
  } catch (error) {
    if (error instanceof LeaseLostDuringReserve) {
      return { kind: 'lease_lost' };
    }

    throw error;
  }
};

// False means the lease is lost, or this reservation was already settled (a retry after a commit
// whose reply was lost). Either way nothing was written: the repo is released only after the charge
// lands.
export const settleSession = ({
  db,
  runId,
  workerId,
  repoId,
  reservation,
  charge,
}: Lease & {
  db: Knex;
  repoId: number;
  reservation: SessionReservation;
  charge: number;
}): Promise<boolean> =>
  withTransaction({
    db,
    callback: async (trx) => {
      if (!(await runManager.recordCharge({ db: trx, runId, workerId, charge }))) {
        return false;
      }

      await repoManager.releaseBudget({
        db: trx,
        repoId,
        month: reservation.month,
        reserved: reservation.reserved,
        charge,
      });

      return true;
    },
  });

// Runs in the sweep's transaction, which holds the run's row lock, so `run` is the reservation
// the charge below settles. The whole reservation is charged: the dead worker's usage is lost.
export const settleExpiredSession = async ({
  db,
  run,
}: {
  db: Knex.Transaction;
  run: Run;
}): Promise<void> => {
  if (!(await runManager.chargeExpiredReservation({ db, runId: run.id }))) {
    return;
  }

  const { reservation } = run.budget;

  if (!reservation) {
    throw new Error(`Run ${run.id} was charged for a reservation it was not read with`);
  }

  const ticket = await ticketManager.findOne({ db, ticketId: run.ticketId });

  if (!ticket) {
    throw new Error(`Ticket ${run.ticketId} for run ${run.id} is missing`);
  }

  await repoManager.releaseBudget({
    db,
    repoId: ticket.repoId,
    month: reservation.month,
    reserved: reservation.reserved,
    charge: reservation.reserved,
  });
};
