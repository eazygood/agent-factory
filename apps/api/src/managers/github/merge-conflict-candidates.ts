import type { Knex } from 'knex';

import type { Repo } from '../../entities/repo.ts';
import type { Run } from '../../entities/run.ts';
import type { Ticket } from '../../entities/ticket.ts';
import * as repoManager from '../repo-manager.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';

export type Candidate = { ticket: Ticket; run: Run; pullRequestNumber: number };

// A review ticket is checked only when its latest run opened a pull request: the simulated agent
// opens none, and a ticket with no number has nothing to ask GitHub about.
export const findCandidatesByRepo = async ({
  db,
}: {
  db: Knex;
}): Promise<{ repo: Repo; candidates: Candidate[] }[]> => {
  const tickets = await ticketManager.findManyByStage({ db, stage: 'review' });

  if (tickets.length === 0) {
    return [];
  }

  const runs = await runManager.findLatestByTicketIds({
    db,
    ticketIds: tickets.map(({ id }) => id),
  });
  const repos = await repoManager.findMany({ db });
  const runByTicketId = new Map(runs.map((run) => [run.ticketId, run]));

  return repos
    .filter(({ status, installationId }) => status === 'connected' && installationId !== null)
    .map((repo) => ({
      repo,
      candidates: tickets.flatMap((ticket) => {
        const run = runByTicketId.get(ticket.id);

        if (ticket.repoId !== repo.id || !run || run.pullRequestNumber === null) {
          return [];
        }

        return [{ ticket, run, pullRequestNumber: run.pullRequestNumber }];
      }),
    }))
    .filter(({ candidates }) => candidates.length > 0);
};
