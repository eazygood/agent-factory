import { RunStatusSchema } from '@agent-factory/contracts';
import { z } from 'zod';

import { BUDGET_LIMITS } from '../entities/budget.ts';
import type { SessionReservation } from '../entities/budget.ts';
import { RUN_BILLING_MODES } from '../entities/run.ts';
import type { Run, RunBudget, RunUsageFacts } from '../entities/run.ts';

const BillingSchema = z.enum(RUN_BILLING_MODES);
const BudgetLimitSchema = z.enum(BUDGET_LIMITS);

// Shared by every run-*-repository: one table, so one mapper. Not itself a repository, so the
// sibling-repository import rule does not apply to it.
export type RunRow = {
  id: number;
  ticket_id: number;
  status: string;
  worker_id: string | null;
  agent: string | null;
  claimed_at: Date | null;
  heartbeat_at: Date | null;
  finished_at: Date | null;
  branch: string | null;
  // integer, not int8, so pg already returns a number.
  pull_request_number: number | null;
  pull_request_url: string | null;
  workspace_path: string | null;
  log_path: string | null;
  trace_id: string | null;
  // integer, text[] and boolean, none of them nullable, so pg returns them as they are.
  sessions_started: number;
  claim_count: number;
  pushed_commits: string[];
  usage_incomplete: boolean;
  // numeric reaches us as a string. The three reservation columns are all null or all set, which
  // a check in the database keeps.
  run_cap_usd: number | string | null;
  budget_charged_usd: number | string;
  budget_reserved_usd: number | string | null;
  budget_reserved_month: string | null;
  budget_limited_by: string | null;
  // int8 and numeric reach us as strings; model_calls and unknown_calls are integer.
  input_tokens: number | string | null;
  output_tokens: number | string | null;
  cache_write_5m_tokens: number | string | null;
  cache_write_1h_tokens: number | string | null;
  cache_read_tokens: number | string | null;
  model_calls: number | null;
  unknown_calls: number | null;
  models: string[] | null;
  cost_usd: number | string | null;
  billing: string | null;
  agent_started_at: Date | null;
  usage_updated_at: Date | null;
  usage_final_at: Date | null;
  created_at: Date;
};

const countOf = ({ value }: { value: number | string | null }): number => Number(value ?? 0);

// The first recordAgentStart writes a cost of 0, so a null cost is only a model with no price.
const costOf = ({ row }: { row: RunRow }): number | null =>
  row.cost_usd === null ? null : Number(row.cost_usd);

// recordAgentStart sets both in one statement, so one without the other is not a started run.
// It also writes every counter, so for a started run the null fallbacks below only cover a row
// edited by hand: the columns stay nullable.
const usageOf = ({ row }: { row: RunRow }): RunUsageFacts | null => {
  if (row.agent_started_at === null || row.billing === null) {
    return null;
  }

  return {
    inputTokens: countOf({ value: row.input_tokens }),
    outputTokens: countOf({ value: row.output_tokens }),
    cacheWrite5mTokens: countOf({ value: row.cache_write_5m_tokens }),
    cacheWrite1hTokens: countOf({ value: row.cache_write_1h_tokens }),
    cacheReadTokens: countOf({ value: row.cache_read_tokens }),
    modelCalls: countOf({ value: row.model_calls }),
    unknownCalls: countOf({ value: row.unknown_calls }),
    models: row.models ?? [],
    costUsd: costOf({ row }),
    billing: BillingSchema.parse(row.billing),
    agentStartedAt: row.agent_started_at,
    usageUpdatedAt: row.usage_updated_at,
    usageFinalAt: row.usage_final_at,
  };
};

// Parsing the month and the limit throws on a null, so a row the check should have refused cannot
// pass as a reservation.
const reservationOf = ({ row }: { row: RunRow }): SessionReservation | null => {
  if (row.budget_reserved_usd === null) {
    return null;
  }

  return {
    reservedUsd: Number(row.budget_reserved_usd),
    month: z.string().parse(row.budget_reserved_month),
    limitedBy: BudgetLimitSchema.parse(row.budget_limited_by),
  };
};

const budgetOf = ({ row }: { row: RunRow }): RunBudget => ({
  capUsd: row.run_cap_usd === null ? null : Number(row.run_cap_usd),
  chargedUsd: Number(row.budget_charged_usd),
  reservation: reservationOf({ row }),
});

export const reverseTransform = ({ row }: { row: RunRow }): Run => ({
  id: row.id,
  ticketId: row.ticket_id,
  status: RunStatusSchema.parse(row.status),
  workerId: row.worker_id,
  agent: row.agent,
  claimedAt: row.claimed_at,
  heartbeatAt: row.heartbeat_at,
  finishedAt: row.finished_at,
  branch: row.branch,
  pullRequestNumber: row.pull_request_number,
  pullRequestUrl: row.pull_request_url,
  workspacePath: row.workspace_path,
  logPath: row.log_path,
  traceId: row.trace_id,
  sessionsStarted: row.sessions_started,
  claimCount: row.claim_count,
  pushedCommits: row.pushed_commits,
  usageIncomplete: row.usage_incomplete,
  usage: usageOf({ row }),
  budget: budgetOf({ row }),
  createdAt: row.created_at,
});
