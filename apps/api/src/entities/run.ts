import { RunBillingSchema } from '@agent-factory/contracts';
import type { RunBilling, RunStatus } from '@agent-factory/contracts';

import type { SessionReservation } from './budget.ts';
import type { ModelUsage } from './model-usage.ts';

// The list lives in the contracts, so the API and the dashboard cannot disagree on it; the
// migration keeps its own literals, as a migration is a frozen record.
export const RUN_BILLING_MODES = RunBillingSchema.options;

export type { RunBilling };

export type RunUsageFacts = ModelUsage & {
  billing: RunBilling;
  agentStartedAt: Date;
  usageUpdatedAt: Date | null;
  usageFinalAt: Date | null;
};

// The cap is enforced against chargedUsd, never the metered cost, which can be a lower bound or
// unknown. capUsd is snapshotted at the first reservation (null before it); the reservation is
// the session in flight, null when none is open.
export type RunBudget = {
  capUsd: number | null;
  chargedUsd: number;
  reservation: SessionReservation | null;
};

export type Run = {
  id: number;
  ticketId: number;
  status: RunStatus;
  workerId: string | null;
  agent: string | null;
  claimedAt: Date | null;
  heartbeatAt: Date | null;
  finishedAt: Date | null;
  branch: string | null;
  pullRequestNumber: number | null;
  pullRequestUrl: string | null;
  workspacePath: string | null;
  logPath: string | null;
  // Set by the first claim that has tracing on and kept by every later one, so a requeued run's
  // claims share one trace. Null when no claim traced it.
  traceId: string | null;
  // claimCount is how many times a worker took the run, requeues included. sessionsStarted is how
  // many agent sessions began: a claim adds one to both, a later session in the same claim only to
  // sessionsStarted. The claim stops handing the run out once sessionsStarted reaches
  // MAX_AGENT_SESSIONS.
  sessionsStarted: number;
  claimCount: number;
  pushedCommits: string[];
  usageIncomplete: boolean;
  // Null until the agent starts: a run that never reached it has no usage to show.
  usage: RunUsageFacts | null;
  budget: RunBudget;
  createdAt: Date;
};

// A ticket's runs added up by the database, one row per ticket with a run that started its agent.
// The cost is null as soon as one run's cost is unknown; atLeast mirrors usageStateOf, and live
// means some run is running without a final write (so a running, incomplete run is both).
export type TicketUsageTotal = {
  ticketId: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  costUsd: number | null;
  costUnknown: boolean;
  atLeast: boolean;
  live: boolean;
};

// What the janitor needs to know about a run: `stale` is decided by the database, from the
// heartbeat and the lease, so no worker clock takes part. A requeued run has no worker until the
// next claim, and a container labelled with an earlier worker's id is then nobody's.
export type RunLiveness = {
  id: number;
  status: RunStatus;
  workerId: string | null;
  stale: boolean;
};
