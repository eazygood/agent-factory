import type { StopTicketResponse } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { StopRefusedError } from '../errors/stop-refused-error.ts';
import { ticketStopManager } from '../managers/index.ts';

export const stopTicket = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<StopTicketResponse> => {
  const result = await ticketStopManager.stopTicketRun({ db, ticketId });

  if (!result.stopped) {
    throw new StopRefusedError({ refusal: result.refusal });
  }

  return { runId: result.runId };
};
