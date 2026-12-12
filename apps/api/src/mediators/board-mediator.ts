import type {
  Board,
  RepoList,
  TicketCard,
  TicketTimeline,
  TimelineEvent,
} from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { SIMULATED_AGENT_NAME } from '../entities/coding-agent.ts';
import type { TicketEvent } from '../entities/event.ts';
import type { Run } from '../entities/run.ts';
import * as boardManager from '../managers/board-manager.ts';
import type { BoardEntry } from '../managers/board-manager.ts';
import * as repoManager from '../managers/repo-manager.ts';

const toRunSummary = ({ run }: { run: Run }): TicketCard['currentRun'] => ({
  id: run.id,
  status: run.status,
  workerId: run.workerId,
  agent: run.agent,
  simulated: run.agent === SIMULATED_AGENT_NAME,
  pullRequestUrl: run.pullRequestUrl,
  workspacePath: run.workspacePath,
  // The path itself stays on the server; the log route looks it up by run id.
  hasLog: run.logPath !== null,
});

const toEventSummary = ({ event }: { event: TicketEvent }): TicketCard['latestEvent'] => ({
  type: event.type,
  message: event.message,
  simulated: event.simulated,
  createdAt: event.createdAt.toISOString(),
});

const toTimelineTicket = ({ entry }: { entry: BoardEntry }): TicketTimeline['ticket'] => ({
  id: entry.ticket.id,
  repo: { id: entry.repo.id, owner: entry.repo.owner, name: entry.repo.name },
  issueNumber: entry.ticket.issueNumber,
  title: entry.ticket.title,
  stage: entry.ticket.stage,
  currentRun: entry.currentRun && toRunSummary({ run: entry.currentRun }),
  updatedAt: entry.ticket.updatedAt.toISOString(),
});

const toCard = ({ entry }: { entry: BoardEntry }): TicketCard => ({
  ...toTimelineTicket({ entry }),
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

  return {
    repos: repos.map(({ id, githubId, owner, name, status }) => ({
      id,
      githubId,
      owner,
      name,
      status,
    })),
  };
};

export const listTicketCards = async ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number | null;
}): Promise<Board> => {
  const entries = await boardManager.findBoard({ db, repoId });

  return { tickets: entries.map((entry) => toCard({ entry })) };
};

export const getTicketTimeline = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<TicketTimeline> => {
  const { entry, events } = await boardManager.findTimeline({ db, ticketId });

  return {
    ticket: toTimelineTicket({ entry }),
    events: events.map((event) => toTimelineEvent({ event })),
  };
};
