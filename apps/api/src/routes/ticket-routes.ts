import type { FastifyInstance } from 'fastify';

import * as boardMediator from '../mediators/board-mediator.ts';
import {
  TicketListQuerySchema,
  TicketParamsSchema,
  type TicketListQuery,
  type TicketParams,
} from './schemas/ticket-schemas.ts';

export const registerTicketRoutes = (app: FastifyInstance) => {
  app.get<{ Querystring: TicketListQuery }>(
    '/tickets',
    { schema: { querystring: TicketListQuerySchema } },
    ({ query }) => boardMediator.listTicketCards({ db: app.db, repoId: query.repoId ?? null }),
  );

  app.get<{ Params: TicketParams }>(
    '/tickets/:ticketId',
    { schema: { params: TicketParamsSchema } },
    ({ params }) => boardMediator.getTicketTimeline({ db: app.db, ticketId: params.ticketId }),
  );
};
