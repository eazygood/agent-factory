import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { NewTicketEvent, TicketEvent } from '../entities/event.ts';
import * as eventManager from './event-manager.ts';
import * as ticketManager from './ticket-manager.ts';

// The only way events are written: every event also bumps the ticket's updated_at, and
// moves its stage when the event changes it, so the board never lags the timeline. With
// `onlyFromStage` the stage moves only out of that one; the event is written either way.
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

  await ticketManager.updateOne({ db, ticketId: event.ticketId, stage, onlyFromStage });

  return recorded;
};
