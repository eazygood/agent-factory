import type { CloseReason, TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { withTransaction } from '../adapters/postgres-adapter.ts';
import { CLOSE_MESSAGE_BY_REASON } from '../entities/ticket-close.ts';
import type { CloseRefusal, CloseResult } from '../entities/ticket-close.ts';
import { DASHBOARD_ACTOR } from '../entities/ticket-retry.ts';
import { TicketNotFoundError } from '../errors/errors.ts';
import * as ticketManager from './ticket-manager.ts';
import * as timelineManager from './timeline-manager.ts';

export type { CloseRefusal, CloseResult };

// The one place the rule lives: only a failed ticket can be closed; a running one is stopped first.
export const isTicketClosable = ({ stage }: { stage: TicketStage }): boolean => stage === 'failed';

// The move is conditional on the stage still being failed, never a read then a write: a retry
// that queued the ticket first leaves no row to move. The event is written only for the winner.
export const closeFailedTicket = ({
  db,
  ticketId,
  reason,
}: {
  db: Knex;
  ticketId: number;
  reason: CloseReason;
}): Promise<CloseResult> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const closed = await ticketManager.updateOneClosedFromFailed({ db: trx, ticketId });

      if (!closed) {
        const ticket = await ticketManager.findOne({ db: trx, ticketId });

        if (!ticket) {
          throw new TicketNotFoundError({ ticketId });
        }

        return { closed: false, refusal: 'not_failed' };
      }

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId,
          runId: null,
          actor: DASHBOARD_ACTOR,
          type: 'ticket_closed',
          message: CLOSE_MESSAGE_BY_REASON[reason],
          simulated: false,
          payload: { source: 'dashboard', reason },
        },
      });

      return { closed: true };
    },
  });
