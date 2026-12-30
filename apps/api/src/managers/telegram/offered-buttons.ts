import type { Knex } from 'knex';

import { isChecksFixable } from '../check-fix-manager.ts';
import { isConflictResolvable } from '../conflict-run-manager.ts';
import * as runManager from '../run-manager.ts';
import * as ticketManager from '../ticket-manager.ts';
import { isTicketRetryable } from '../ticket-retry-manager.ts';

// Try again follows the ticket as it is now, not as it was when the run failed: the owner may
// have queued it from the dashboard in between.
export const isTryAgainOffered = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => {
  const ticket = await ticketManager.findOne({ db, ticketId });
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  return (
    ticket !== null &&
    isTicketRetryable({ stage: ticket.stage, latestRunAgent: latestRun?.agent ?? null })
  );
};

// Checked as the message is built, as Try again is: the conflict may be gone by now.
export const isResolveOffered = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => {
  const ticket = await ticketManager.findOne({ db, ticketId });
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  return (
    ticket !== null &&
    isConflictResolvable({
      stage: ticket.stage,
      hasMergeConflicts: ticket.hasMergeConflicts,
      latestRunAgent: latestRun?.agent ?? null,
    })
  );
};

// Checked as the message is built: the checks may have passed, or a run started, since.
export const isFixChecksOffered = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<boolean> => {
  const ticket = await ticketManager.findOne({ db, ticketId });
  const [latestRun] = await runManager.findLatestByTicketIds({ db, ticketIds: [ticketId] });

  return (
    ticket !== null &&
    latestRun?.status !== 'queued' &&
    latestRun?.status !== 'running' &&
    isChecksFixable({
      stage: ticket.stage,
      hasFailedChecks: ticket.hasFailedChecks,
      latestRunAgent: latestRun?.agent ?? null,
    })
  );
};
