import { CurrencySchema } from '@agent-factory/contracts';

import type { DbExecutor } from '../adapters/postgres-adapter.ts';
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
  cost: usage.cost,
});

// The database clock, as for the lease, so the three usage times share one clock. The totals are
// absolute: a write sets them and never adds, so a retried write cannot count a call twice. The
// caller adds the session to what the earlier sessions summed to.
const usageChanges = ({ db, usage }: { db: DbExecutor; usage: ModelUsage }) => ({
  ...usageCounters({ usage }),
  usage_updated_at: db.raw('clock_timestamp()'),
});

// The columns of usageCounters that hold a token or call count; models and cost are not
// counts and are handled apart below.
const TOKEN_AND_CALL_COUNT_COLUMNS = [
  'input_tokens',
  'output_tokens',
  'cache_write_5m_tokens',
  'cache_write_1h_tokens',
  'cache_read_tokens',
  'model_calls',
  'unknown_calls',
];

// A start keeps what earlier sessions summed to and zeroes only the columns no session has
// written yet. A null cost after the first start is a model with no price, so it must stay null.
const countersAtSessionStart = ({ db }: { db: DbExecutor }) => ({
  ...Object.fromEntries(
    TOKEN_AND_CALL_COUNT_COLUMNS.map((column) => [column, db.raw('COALESCE(??, 0)', [column])]),
  ),
  models: db.raw(`COALESCE(models, '{}')`),
  cost: db.raw('CASE WHEN agent_started_at IS NULL THEN 0 ELSE cost END'),
});

// Every session of a run starts here. The first one zeroes the facts, so a null cost only ever
// means a model with no price; a later one reopens the final write and keeps the totals, which
// its own live and final writes then extend. usage_updated_at stays as it is: no usage has been
// saved by this session yet.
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
    changes: {
      ...countersAtSessionStart({ db }),
      billing,
      agent_started_at: db.raw('COALESCE(agent_started_at, clock_timestamp())'),
      usage_final_at: null,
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

// usageStateOf in SQL: an incomplete run is `at_least` whatever else is true; no final write is
// `live` while the run is running and `at_least` after; with a final write it is `at_least` only
// when a call went uncounted. A null count reads as 0, as it does in run-row.
const AT_LEAST_SQL = `usage_incomplete
  OR (usage_final_at IS NULL AND status <> 'running')
  OR (usage_final_at IS NOT NULL AND COALESCE(unknown_calls, 0) > 0)`;
const LIVE_SQL = `status = 'running' AND usage_final_at IS NULL`;

// pg returns sum() and count() as strings, and bool_or() as a boolean.
type UsageTotalRow = {
  ticket_id: number;
  input_total: string;
  output_total: string;
  cache_write_total: string;
  cache_read_total: string;
  cost_total: string | null;
  cost_unknown: boolean;
  currency: string;
  currency_count: string;
  at_least: boolean;
  live: boolean;
};

// Adding amounts in different currencies gives no number worth showing, so a ticket whose runs
// disagree has no cost, as one with an unpriced run has none.
export const toTicketUsageTotal = ({ row }: { row: UsageTotalRow }): TicketUsageTotal => {
  const inputTokens = Number(row.input_total);
  const outputTokens = Number(row.output_total);
  const cacheWriteTokens = Number(row.cache_write_total);
  const cacheReadTokens = Number(row.cache_read_total);

  const costUnknown = row.cost_unknown || Number(row.currency_count) > 1;

  return {
    ticketId: row.ticket_id,
    totalTokens: inputTokens + outputTokens + cacheWriteTokens + cacheReadTokens,
    inputTokens,
    outputTokens,
    cacheWriteTokens,
    cacheReadTokens,
    // sum() skips a null, so a sum over an unpriced run would look like a real total.
    cost: costUnknown || row.cost_total === null ? null : Number(row.cost_total),
    currency: CurrencySchema.parse(row.currency),
    costUnknown,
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
      db.raw('sum(cost) AS cost_total'),
      db.raw('bool_or(cost IS NULL) AS cost_unknown'),
      db.raw('min(currency) AS currency'),
      db.raw('count(DISTINCT currency) AS currency_count'),
      db.raw(`bool_or(${AT_LEAST_SQL}) AS at_least`),
      db.raw(`bool_or(${LIVE_SQL}) AS live`),
    )
    .whereIn('ticket_id', ticketIds)
    .whereNotNull('agent_started_at')
    .whereNotNull('billing')
    .groupBy('ticket_id');

  return rows.map((row) => toTicketUsageTotal({ row }));
};
