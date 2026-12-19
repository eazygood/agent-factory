import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { DEFAULT_MONTHLY_BUDGET_USD, MIN_SESSION_RESERVATION_USD } from '../entities/budget.ts';
import { DbTables } from './db-tables.ts';

// The scale of the numeric(12, 6) money columns.
const MONEY_SCALE = 6;

// The row is locked first, so a concurrent reserve waits here and then sizes its allowance from
// the counters the first one committed. The month and the allowance are worked out once, in
// `sized`, because the SET, the WHERE and the RETURNING all need them and a RETURNING that read
// the repos columns would see the new row. The allowance is cut to the column's scale, never
// rounded up, so what comes back is exactly what was stored. A month other than the stored one
// counts nothing as committed, and the SET starts that month's counters over.
const RESERVE_SQL = `
  WITH locked AS (
    SELECT id, budget_month, budget_spent_usd, budget_reserved_usd, monthly_budget_usd
    FROM ${DbTables.Repos}
    WHERE id = ?
    FOR UPDATE
  ),
  sized AS (
    SELECT
      locked.id,
      current_month.month,
      COALESCE(locked.budget_month = current_month.month, false) AS same_month,
      trunc(
        LEAST(
          CAST(? AS numeric),
          COALESCE(locked.monthly_budget_usd, CAST(? AS numeric))
            - CASE WHEN locked.budget_month = current_month.month
                THEN locked.budget_spent_usd + locked.budget_reserved_usd
                ELSE 0 END
        ),
        ${MONEY_SCALE}
      ) AS amount
    FROM locked
    CROSS JOIN (
      SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM') AS month
    ) AS current_month
  )
  UPDATE ${DbTables.Repos} SET
    budget_spent_usd = CASE WHEN sized.same_month THEN ${DbTables.Repos}.budget_spent_usd ELSE 0 END,
    budget_reserved_usd = CASE WHEN sized.same_month
      THEN ${DbTables.Repos}.budget_reserved_usd ELSE 0 END + sized.amount,
    budget_month = sized.month,
    updated_at = now()
  FROM sized
  WHERE ${DbTables.Repos}.id = sized.id AND sized.amount >= CAST(? AS numeric)
  RETURNING sized.amount AS reserved_usd, sized.month AS month`;

// pg returns numeric as a string.
type ReservationRow = { reserved_usd: string; month: string };

// Null: the repo is unknown or has less than the minimum left this month, so nothing is reserved.
export const reserveBudget = async ({
  db,
  repoId,
  wantedUsd,
}: {
  db: DbExecutor;
  repoId: number;
  wantedUsd: number;
}): Promise<{ reservedUsd: number; month: string } | null> => {
  const { rows } = await db.raw<{ rows: ReservationRow[] }>(RESERVE_SQL, [
    repoId,
    wantedUsd,
    DEFAULT_MONTHLY_BUDGET_USD,
    MIN_SESSION_RESERVATION_USD,
  ]);
  const [row] = rows;

  return row ? { reservedUsd: Number(row.reserved_usd), month: row.month } : null;
};

// Only the month the reservation was made in matches, so a settle that arrives after the counters
// moved on changes nothing, and the new month never pays for the old one. A repeated settle never
// reaches this: the run's own write comes first and matches only while its reservation is open.
// GREATEST is a backstop, so a figure that drifted cannot take reserved below zero.
export const releaseBudget = async ({
  db,
  repoId,
  month,
  reservedUsd,
  chargeUsd,
}: {
  db: DbExecutor;
  repoId: number;
  month: string;
  reservedUsd: number;
  chargeUsd: number;
}): Promise<void> => {
  await db(DbTables.Repos)
    .where({ id: repoId, budget_month: month })
    .update({
      budget_spent_usd: db.raw('budget_spent_usd + ?', [chargeUsd]),
      budget_reserved_usd: db.raw('GREATEST(budget_reserved_usd - ?, 0)', [reservedUsd]),
      updated_at: db.fn.now(),
    });
};
