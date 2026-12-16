import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { EMPTY_USAGE } from '../entities/model-usage.ts';
import type { ModelUsage } from '../entities/model-usage.ts';
import type { Run, RunBilling, TicketUsageTotal } from '../entities/run.ts';
import { DbTables } from './db-tables.ts';
import { updateOwned } from './run-fenced-update.ts';
import type { Lease } from './run-fenced-update.ts';

const usageCounters = ({ usage }: { usage: ModelUsage }) => ({
  input_tokens: usage.inputTokens,
  output_tokens: usage.outputTokens,
  cache_write_5m_tokens: usage.cacheWrite5mTokens,
  cache_write_1h_tokens: usage.cacheWrite1hTokens,
  cache_read_tokens: usage.cacheReadTokens,
  model_calls: usage.modelCalls,
  unknown_calls: usage.unknownCalls,
  models: usage.models,
  cost_usd: usage.costUsd,
});

// The database clock, as for the lease, so the three usage times share one clock. The totals are
// absolute: a write sets them and never adds, so a retried write cannot count a call twice.
const usageChanges = ({ db, usage }: { db: DbExecutor; usage: ModelUsage }) => ({
  ...usageCounters({ usage }),
  usage_updated_at: db.raw('clock_timestamp()'),
});

export const recordAgentStart = ({
  db,
  runId,
  workerId,
  billing,
}: Lease & { billing: RunBilling }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    // Zero facts with the start, so a null cost_usd only ever means a model with no price.
    // usage_updated_at stays null: no usage has been saved yet.
    changes: {
      ...usageCounters({ usage: EMPTY_USAGE }),
      billing,
      agent_started_at: db.raw('clock_timestamp()'),
    },
  });

export const recordUsage = ({
  db,
  runId,
  workerId,
  usage,
}: Lease & { usage: ModelUsage }): Promise<Run | null> =>
  updateOwned({ db, runId, workerId, changes: usageChanges({ db, usage }) });

export const recordFinalUsage = ({
  db,
  runId,
  workerId,
  usage,
}: Lease & { usage: ModelUsage }): Promise<Run | null> =>
  updateOwned({
    db,
    runId,
    workerId,
    changes: { ...usageChanges({ db, usage }), usage_final_at: db.raw('clock_timestamp()') },
  });

// usageStateOf in SQL: no final write is `live` while the run is running and `at_least` after;
// with a final write it is `at_least` only when a call went uncounted. A null count reads as 0,
// as it does in run-row.
const AT_LEAST_SQL = `(usage_final_at IS NULL AND status <> 'running')
  OR (usage_final_at IS NOT NULL AND COALESCE(unknown_calls, 0) > 0)`;
const LIVE_SQL = `status = 'running' AND usage_final_at IS NULL`;

// pg returns sum() as a string, and bool_or() as a boolean.
type UsageTotalRow = {
  ticket_id: number;
  input_total: string;
  output_total: string;
  cache_write_total: string;
  cache_read_total: string;
  cost_total: string | null;
  cost_unknown: boolean;
  at_least: boolean;
  live: boolean;
};

const toTicketUsageTotal = ({ row }: { row: UsageTotalRow }): TicketUsageTotal => {
  const inputTokens = Number(row.input_total);
  const outputTokens = Number(row.output_total);
  const cacheWriteTokens = Number(row.cache_write_total);
  const cacheReadTokens = Number(row.cache_read_total);

  return {
    ticketId: row.ticket_id,
    totalTokens: inputTokens + outputTokens + cacheWriteTokens + cacheReadTokens,
    inputTokens,
    outputTokens,
    cacheWriteTokens,
    cacheReadTokens,
    // sum() skips a null, so a sum over an unpriced attempt would look like a real total.
    costUsd: row.cost_unknown || row.cost_total === null ? null : Number(row.cost_total),
    costUnknown: row.cost_unknown,
    atLeast: row.at_least,
    live: row.live,
  };
};

// One statement for any number of tickets. A run counts once its agent started with a billing
// mode, the same test run-row uses to give it a usage; a ticket with no such run has no row.
export const sumUsageByTicketIds = async ({
  db,
  ticketIds,
}: {
  db: DbExecutor;
  ticketIds: number[];
}): Promise<TicketUsageTotal[]> => {
  const rows = await db(DbTables.Runs)
    .select<UsageTotalRow[]>(
      'ticket_id',
      db.raw('COALESCE(sum(input_tokens), 0) AS input_total'),
      db.raw('COALESCE(sum(output_tokens), 0) AS output_total'),
      db.raw(
        'COALESCE(sum(cache_write_5m_tokens), 0) + COALESCE(sum(cache_write_1h_tokens), 0) AS cache_write_total',
      ),
      db.raw('COALESCE(sum(cache_read_tokens), 0) AS cache_read_total'),
      db.raw('sum(cost_usd) AS cost_total'),
      db.raw('bool_or(cost_usd IS NULL) AS cost_unknown'),
      db.raw(`bool_or(${AT_LEAST_SQL}) AS at_least`),
      db.raw(`bool_or(${LIVE_SQL}) AS live`),
    )
    .whereIn('ticket_id', ticketIds)
    .whereNotNull('agent_started_at')
    .whereNotNull('billing')
    .groupBy('ticket_id');

  return rows.map((row) => toTicketUsageTotal({ row }));
};
