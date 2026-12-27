import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewTicketEvent, TicketEvent } from '../entities/event.ts';
import * as eventManager from './event-manager.ts';
import * as ticketManager from './ticket-manager.ts';

// Fixed text: the reason a failure ended in closed is only that GitHub's issue is closed.
export const FAILURE_CLOSED_MESSAGE = 'The issue is closed on GitHub, so the ticket is closed';

// The only way events are written: every event also bumps the ticket's updated_at, and
// moves its stage when the event changes it, so the board never lags the timeline. With
// `onlyFromStage` the stage moves only out of that one; the event is written either way.
// A move to failed lands in closed while the issue is closed, and that gets its own event.
export const recordEvent = async ({
  db,
  event,
  stage,
  onlyFromStage,
}: {
  db: Knex;
  event: NewTicketEvent;
  stage?: TicketStage;
  onlyFromStage?: TicketStage;
}): Promise<TicketEvent> => {
  const recorded = await eventManager.createOne({ db, event });
  const landedIn = await ticketManager.updateOne({
    db,
    ticketId: event.ticketId,
    stage,
    onlyFromStage,
  });

  if (stage === 'failed' && landedIn === 'closed') {
    await eventManager.createOne({
      db,
      event: { ...event, type: 'ticket_closed', message: FAILURE_CLOSED_MESSAGE, payload: null },
    });
  }

  return recorded;
};
