import type { Knex } from 'knex';

import { TicketNotFoundError } from '../errors/errors.ts';
import type { TicketEvent } from '../entities/event.ts';
import type { Repo } from '../entities/repo.ts';
import type { Run } from '../entities/run.ts';
import type { Ticket } from '../entities/ticket.ts';
import * as eventManager from './event-manager.ts';
import * as repoManager from './repo-manager.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';

export type BoardEntry = {
  ticket: Ticket;
  repo: Repo;
  currentRun: Run | null;
  latestEvent: TicketEvent | null;
};

const byTicketId = <T extends { ticketId: number }>({ items }: { items: T[] }) =>
  new Map(items.map((item) => [item.ticketId, item]));

// Four reads joined in memory by id, so the board costs a fixed number of queries however many
// tickets it holds. Repos are listed whole: the demo has few, and every ticket's repo is among them.
const toEntries = async ({
  db,
  tickets,
}: {
  db: Knex;
  tickets: Ticket[];
}): Promise<BoardEntry[]> => {
  const ticketIds = tickets.map((ticket) => ticket.id);
  const [repos, runs, events] = await Promise.all([
    repoManager.findMany({ db }),
    runManager.findLatestByTicketIds({ db, ticketIds }),
    eventManager.findLatestByTicketIds({ db, ticketIds }),
  ]);
  const repoById = new Map(repos.map((repo) => [repo.id, repo]));
  const runByTicket = byTicketId({ items: runs });
  const eventByTicket = byTicketId({ items: events });

  return tickets.map((ticket) => {
    const repo = repoById.get(ticket.repoId);

    if (!repo) {
      throw new Error(`Repo ${ticket.repoId} for ticket ${ticket.id} is missing`);
    }

    return {
      ticket,
      repo,
      currentRun: runByTicket.get(ticket.id) ?? null,
      latestEvent: eventByTicket.get(ticket.id) ?? null,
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
}): Promise<{ entry: BoardEntry; events: TicketEvent[] }> => {
  const ticket = await ticketManager.findOne({ db, ticketId });

  if (!ticket) {
    throw new TicketNotFoundError({ ticketId });
  }

  const [[entry], events] = await Promise.all([
    toEntries({ db, tickets: [ticket] }),
    eventManager.findMany({ db, ticketId }),
  ]);

  return { entry: entry!, events };
};
