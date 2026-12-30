import type { Knex } from 'knex';

import { TicketNotFoundError } from '../errors/errors.ts';
import type { TicketEvent } from '../entities/event.ts';
import type { Repo } from '../entities/repo.ts';
import type { Run, TicketUsageTotal } from '../entities/run.ts';
import type { Ticket } from '../entities/ticket.ts';
import { isChecksFixable } from './check-fix-manager.ts';
import { isConflictResolvable } from './conflict-run-manager.ts';
import * as eventManager from './event-manager.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import { isTicketRetryable } from './ticket-retry-manager.ts';
import { isTicketClosable } from './ticket-close-manager.ts';
import { isRunStoppable } from './ticket-stop-manager.ts';

export type BoardEntry = {
  ticket: Ticket;
  repo: Repo;
  currentRun: Run | null;
  latestEvent: TicketEvent | null;
  // Null when none of the ticket's runs ever started the agent.
  usageTotal: TicketUsageTotal | null;
  retryable: boolean;
  stoppable: boolean;
  closable: boolean;
  conflictsResolvable: boolean;
  checksFixable: boolean;
};

// Five reads joined in memory by id, so the board costs a fixed number of queries however many
// tickets it holds. Repos are listed whole: the demo has few, and every ticket's repo is among them.
const toEntries = async ({
  db,
  tickets,
}: {
  db: Knex;
  tickets: Ticket[];
}): Promise<BoardEntry[]> => {
  const ticketIds = tickets.map((ticket) => ticket.id);
  const [repos, runs, events, usageTotals] = await Promise.all([
    repoManager.findMany({ db }),
    runManager.findLatestByTicketIds({ db, ticketIds }),
    eventManager.findLatestByTicketIds({ db, ticketIds }),
    runManager.sumUsageByTicketIds({ db, ticketIds }),
  ]);
  const repoById = new Map(repos.map((repo) => [repo.id, repo]));
  const runByTicket = new Map(runs.map((run) => [run.ticketId, run]));
  const eventByTicket = new Map(events.map((event) => [event.ticketId, event]));
  const usageByTicket = new Map(usageTotals.map((total) => [total.ticketId, total]));

  return tickets.map((ticket) => {
    const repo = repoById.get(ticket.repoId);

    if (!repo) {
      throw new Error(`Repo ${ticket.repoId} for ticket ${ticket.id} is missing`);
    }

    const currentRun = runByTicket.get(ticket.id) ?? null;

    return {
      ticket,
      repo,
      currentRun,
      latestEvent: eventByTicket.get(ticket.id) ?? null,
      usageTotal: usageByTicket.get(ticket.id) ?? null,
      stoppable: isRunStoppable({ run: currentRun }),
      closable: isTicketClosable({ stage: ticket.stage }),
      retryable: isTicketRetryable({
        stage: ticket.stage,
        latestRunAgent: currentRun?.agent ?? null,
      }),
      conflictsResolvable: isConflictResolvable({
        stage: ticket.stage,
        hasMergeConflicts: ticket.hasMergeConflicts,
        latestRunAgent: currentRun?.agent ?? null,
      }),
      checksFixable: isChecksFixable({
        stage: ticket.stage,
        hasFailedChecks: ticket.hasFailedChecks,
        latestRunAgent: currentRun?.agent ?? null,
      }),
    };
  });
};

export const findBoard = async ({
  db,
  repoId,
}: {
  db: Knex;
  repoId: number | null;
}): Promise<BoardEntry[]> => {
  const tickets = await ticketManager.findMany({ db, repoId });

  return toEntries({ db, tickets });
};

export const findTimeline = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<{ entry: BoardEntry; events: TicketEvent[]; runs: Run[] }> => {
  const ticket = await ticketManager.findOne({ db, ticketId });

  if (!ticket) {
    throw new TicketNotFoundError({ ticketId });
  }

  // Every run, newest first: the card shows the latest, the timeline all of them.
  const [[entry], events, runs] = await Promise.all([
    toEntries({ db, tickets: [ticket] }),
    eventManager.findMany({ db, ticketId }),
    runManager.findManyByTicketId({ db, ticketId }),
  ]);

  return { entry: entry!, events, runs };
};
