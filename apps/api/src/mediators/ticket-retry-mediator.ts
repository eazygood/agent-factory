import type { RetryTicketResponse } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { RetryRefusedError } from '../errors/retry-refused-error.ts';
import { ticketRetryManager } from '../managers/index.ts';

export const retryTicket = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<RetryTicketResponse> => {
  const result = await ticketRetryManager.retryFailedTicket({
    db,
    ticketId,
    source: 'dashboard',
  });

  if (!result.queued) {
    throw new RetryRefusedError({ refusal: result.refusal });
  }

  return { runId: result.runId };
};
