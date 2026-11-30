import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import type { CodingAgent } from '../entities/coding-agent.ts';
import type { Run } from '../entities/run.ts';
import type { Ticket } from '../entities/ticket.ts';
import * as runManager from './run-manager.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type ClaimedRun = { run: Run; ticket: Ticket };

// The ticket is loaded after run_claimed is recorded so the returned stage already reads
// in_progress. Null means nothing was queued, which is not an error.
export const claimNextRun = ({
  db,
  workerId,
  agent,
}: {
  db: Knex;
  workerId: string;
  agent: CodingAgent;
}): Promise<ClaimedRun | null> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const run = await runManager.claimNextQueued({ db: trx, workerId, agent: agent.name });

      if (!run) {
        return null;
      }

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: run.ticketId,
          runId: run.id,
          actor: workerId,
          type: 'run_claimed',
          message: `Claimed by ${workerId}`,
          simulated: false,
          payload: { agent: agent.name },
        },
        stage: 'in_progress',
      });

      const ticket = await ticketManager.findOne({ db: trx, ticketId: run.ticketId });

      if (!ticket) {
        throw new Error(`Ticket ${run.ticketId} for run ${run.id} is missing`);
      }

      return { run, ticket };
    },
  });
