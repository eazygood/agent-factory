import type { CloseReason, CloseTicketResponse } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { CloseRefusedError } from '../errors/close-refused-error.ts';
import { ticketCloseManager } from '../managers/index.ts';

export const closeTicket = async ({
  db,
  ticketId,
  reason,
}: {
  db: Knex;
  ticketId: number;
  reason: CloseReason;
}): Promise<CloseTicketResponse> => {
  const result = await ticketCloseManager.closeFailedTicket({ db, ticketId, reason });

  if (!result.closed) {
    throw new CloseRefusedError({ refusal: result.refusal });
  }

  return { ticketId };
};
