import type { FastifyInstance } from 'fastify';

import * as externalRunMediator from '../mediators/external-run-mediator.ts';
import {
  ClaimBodySchema,
  FinishBodySchema,
  RunParamsSchema,
  StepBodySchema,
  type ClaimBody,
  type FinishBody,
  type RunParams,
  type StepBody,
} from './schemas/external-run-schemas.ts';
import { TicketParamsSchema, type TicketParams } from './schemas/ticket-schemas.ts';

const HTTP_CREATED = 201;

export const registerExternalRunRoutes = (app: FastifyInstance) => {
  app.post<{ Params: TicketParams; Body: ClaimBody }>(
    '/tickets/:ticketId/claim',
    { schema: { params: TicketParamsSchema, body: ClaimBodySchema } },
    ({ params, body }) =>
      externalRunMediator.claimTicketRun({
        db: app.db,
        ticketId: params.ticketId,
        agent: body.agent,
        sessionId: body.sessionId,
      }),
  );

  app.post<{ Params: RunParams; Body: StepBody }>(
    '/runs/:runId/steps',
    { schema: { params: RunParamsSchema, body: StepBodySchema } },
    async ({ params, body }, reply) => {
      const result = await externalRunMediator.reportRunStep({
        db: app.db,
        runId: params.runId,
        step: body,
      });

      return reply.status(HTTP_CREATED).send(result);
    },
  );

  app.post<{ Params: RunParams; Body: FinishBody }>(
    '/runs/:runId/finish',
    { schema: { params: RunParamsSchema, body: FinishBodySchema } },
    ({ params, body }) =>
      externalRunMediator.finishRun({ db: app.db, runId: params.runId, status: body.status }),
  );
};
