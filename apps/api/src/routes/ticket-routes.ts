import { CloseTicketRequestSchema, type CloseTicketRequest } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';

import type { AppConfig } from '../config/index.ts';
import * as boardMediator from '../mediators/board-mediator.ts';
import * as checkFixMediator from '../mediators/check-fix-mediator.ts';
import * as conflictRunMediator from '../mediators/conflict-run-mediator.ts';
import * as ticketCloseMediator from '../mediators/ticket-close-mediator.ts';
import * as ticketRetryMediator from '../mediators/ticket-retry-mediator.ts';
import * as ticketStopMediator from '../mediators/ticket-stop-mediator.ts';
import { requireSameOriginOrApiToken } from './same-origin-or-token.ts';
import {
  TicketListQuerySchema,
  TicketParamsSchema,
  type TicketListQuery,
  type TicketParams,
} from './schemas/ticket-schemas.ts';

const HTTP_ACCEPTED = 202;

export const registerTicketRoutes = (
  app: FastifyInstance,
  {
    apiToken,
    traceLinks,
  }: { apiToken: AppConfig['apiToken']; traceLinks: AppConfig['traceLinks'] },
) => {
  app.get<{ Querystring: TicketListQuery }>(
    '/tickets',
    { schema: { querystring: TicketListQuerySchema } },
    ({ query }) =>
      boardMediator.listTicketCards({ db: app.db, repoId: query.repoId ?? null, traceLinks }),
  );

  app.get<{ Params: TicketParams }>(
    '/tickets/:ticketId',
    { schema: { params: TicketParamsSchema } },
    ({ params }) =>
      boardMediator.getTicketTimeline({ db: app.db, ticketId: params.ticketId, traceLinks }),
  );

  app.post<{ Params: TicketParams }>(
    '/tickets/:ticketId/retry',
    {
      preValidation: requireSameOriginOrApiToken({ token: apiToken }),
      schema: { params: TicketParamsSchema },
    },
    async ({ params }, reply) => {
      const retried = await ticketRetryMediator.retryTicket({
        db: app.db,
        ticketId: params.ticketId,
      });

      return reply.status(HTTP_ACCEPTED).send(retried);
    },
  );

  app.post<{ Params: TicketParams }>(
    '/tickets/:ticketId/resolve-conflicts',
    {
      preValidation: requireSameOriginOrApiToken({ token: apiToken }),
      schema: { params: TicketParamsSchema },
    },
    async ({ params }, reply) => {
      const requested = await conflictRunMediator.resolveConflicts({
        db: app.db,
        ticketId: params.ticketId,
      });

      return reply.status(HTTP_ACCEPTED).send(requested);
    },
  );

  app.post<{ Params: TicketParams }>(
    '/tickets/:ticketId/fix-checks',
    {
      preValidation: requireSameOriginOrApiToken({ token: apiToken }),
      schema: { params: TicketParamsSchema },
    },
    async ({ params }, reply) => {
      const requested = await checkFixMediator.fixChecks({
        db: app.db,
        ticketId: params.ticketId,
      });

      return reply.status(HTTP_ACCEPTED).send(requested);
    },
  );

  app.post<{ Params: TicketParams }>(
    '/tickets/:ticketId/stop',
    {
      preValidation: requireSameOriginOrApiToken({ token: apiToken }),
      schema: { params: TicketParamsSchema },
    },
    async ({ params }, reply) => {
      const stopped = await ticketStopMediator.stopTicket({
        db: app.db,
        ticketId: params.ticketId,
      });

      return reply.status(HTTP_ACCEPTED).send(stopped);
    },
  );

  app.post<{ Params: TicketParams; Body: CloseTicketRequest }>(
    '/tickets/:ticketId/close',
    {
      preValidation: requireSameOriginOrApiToken({ token: apiToken }),
      schema: { params: TicketParamsSchema, body: CloseTicketRequestSchema },
    },
    async ({ params, body }, reply) => {
      const closed = await ticketCloseMediator.closeTicket({
        db: app.db,
        ticketId: params.ticketId,
        reason: body.reason,
      });

      return reply.status(HTTP_ACCEPTED).send(closed);
    },
  );
};
