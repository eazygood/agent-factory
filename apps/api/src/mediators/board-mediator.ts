import type {
  Board,
  RepoList,
  RunSummary,
  RunUsage,
  TicketCard,
  TicketTimeline,
  TimelineEvent,
  UsageTotal,
} from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { AppConfig } from '../config/index.ts';
import { currentBudgetMonth, repoBudgetView } from '../entities/budget.ts';
import { SIMULATED_AGENT_NAME } from '../entities/coding-agent.ts';
import type { TicketEvent } from '../entities/event.ts';
import { usageStateOf } from '../entities/model-usage.ts';
import type { Run, TicketUsageTotal } from '../entities/run.ts';
import { boardManager, repoManager } from '../managers/index.ts';

type TraceLinks = AppConfig['traceLinks'];

// Null for a run whose agent never started. The state comes from the same function the worker
// side uses, so a card and a log line cannot disagree about what a number means.
const toRunUsage = ({ run }: { run: Run }): RunUsage | null => {
  const { usage } = run;

  if (usage === null) {
    return null;
  }

  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheWrite5mTokens: usage.cacheWrite5mTokens,
    cacheWrite1hTokens: usage.cacheWrite1hTokens,
    cacheReadTokens: usage.cacheReadTokens,
    modelCalls: usage.modelCalls,
    unknownCalls: usage.unknownCalls,
    models: usage.models,
    cost: usage.cost,
    billing: usage.billing,
    state: usageStateOf({
      status: run.status,
      usageFinalAt: usage.usageFinalAt,
      unknownCalls: usage.unknownCalls,
      usageIncomplete: run.usageIncomplete,
    }),
  };
};

// Picked field by field: the row's ticketId is not part of the response.
const toUsageTotal = ({ total }: { total: TicketUsageTotal }): UsageTotal => ({
  totalTokens: total.totalTokens,
  inputTokens: total.inputTokens,
  outputTokens: total.outputTokens,
  cacheWriteTokens: total.cacheWriteTokens,
  cacheReadTokens: total.cacheReadTokens,
  cost: total.cost,
  currency: total.currency,
  atLeast: total.atLeast,
  live: total.live,
  costUnknown: total.costUnknown,
});

// The base URL arrives without trailing slashes, so no `//project` can come out of this.
const traceUrlOf = ({
  traceLinks,
  traceId,
}: {
  traceLinks: TraceLinks;
  traceId: string | null;
}): string | null => {
  if (traceLinks === null || traceId === null) {
    return null;
  }

  return `${traceLinks.baseUrl}/project/${traceLinks.projectId}/traces/${traceId}`;
};

const toRunSummary = ({ run, traceLinks }: { run: Run; traceLinks: TraceLinks }): RunSummary => ({
  id: run.id,
  status: run.status,
  workerId: run.workerId,
  agent: run.agent,
  simulated: run.agent === SIMULATED_AGENT_NAME,
  pullRequestUrl: run.pullRequestUrl,
  workspacePath: run.workspacePath,
  // The path itself stays on the server; the log route looks it up by run id.
  hasLog: run.logPath !== null,
  traceUrl: traceUrlOf({ traceLinks, traceId: run.traceId }),
  sessionsStarted: run.sessionsStarted,
  runCap: run.budget.cap,
  currency: run.currency,
  usage: toRunUsage({ run }),
});

const toEventSummary = ({ event }: { event: TicketEvent }): TicketCard['latestEvent'] => ({
  type: event.type,
  message: event.message,
  simulated: event.simulated,
  createdAt: event.createdAt.toISOString(),
});

const toTimelineTicket = ({
  entry,
  traceLinks,
}: {
  entry: boardManager.BoardEntry;
  traceLinks: TraceLinks;
}): TicketTimeline['ticket'] => ({
  id: entry.ticket.id,
  repo: { id: entry.repo.id, owner: entry.repo.owner, name: entry.repo.name },
  issueNumber: entry.ticket.issueNumber,
  title: entry.ticket.title,
  stage: entry.ticket.stage,
  currentRun: entry.currentRun && toRunSummary({ run: entry.currentRun, traceLinks }),
  usageTotal: entry.usageTotal && toUsageTotal({ total: entry.usageTotal }),
  retryable: entry.retryable,
  stoppable: entry.stoppable,
  closable: entry.closable,
  hasMergeConflicts: entry.ticket.hasMergeConflicts,
  hasFailedChecks: entry.ticket.hasFailedChecks,
  conflictsResolvable: entry.conflictsResolvable,
  checksFixable: entry.checksFixable,
  updatedAt: entry.ticket.updatedAt.toISOString(),
});

const toCard = ({
  entry,
  traceLinks,
}: {
  entry: boardManager.BoardEntry;
  traceLinks: TraceLinks;
}): TicketCard => ({
  ...toTimelineTicket({ entry, traceLinks }),
  latestEvent: entry.latestEvent && toEventSummary({ event: entry.latestEvent }),
});

const toTimelineEvent = ({ event }: { event: TicketEvent }): TimelineEvent => ({
  id: event.id,
  type: event.type,
  actor: event.actor,
  message: event.message,
  simulated: event.simulated,
  payload: event.payload,
  createdAt: event.createdAt.toISOString(),
});

export const listRepos = async ({ db }: { db: Knex }): Promise<RepoList> => {
  const repos = await repoManager.findMany({ db });
  const month = currentBudgetMonth({ now: new Date() });

  return {
    repos: repos.map((repo) => ({
      id: repo.id,
      githubId: repo.githubId,
      owner: repo.owner,
      name: repo.name,
      status: repo.status,
      budget: repoBudgetView({ repo, month }),
    })),
  };
};

export const listTicketCards = async ({
  db,
  repoId,
  traceLinks,
}: {
  db: Knex;
  repoId: number | null;
  traceLinks: TraceLinks;
}): Promise<Board> => {
  const entries = await boardManager.findBoard({ db, repoId });

  return { tickets: entries.map((entry) => toCard({ entry, traceLinks })) };
};

export const getTicketTimeline = async ({
  db,
  ticketId,
  traceLinks,
}: {
  db: Knex;
  ticketId: number;
  traceLinks: TraceLinks;
}): Promise<TicketTimeline> => {
  const { entry, events, runs } = await boardManager.findTimeline({ db, ticketId });

  return {
    ticket: toTimelineTicket({ entry, traceLinks }),
    events: events.map((event) => toTimelineEvent({ event })),
    runs: runs.map((run) => toRunSummary({ run, traceLinks })),
  };
};
