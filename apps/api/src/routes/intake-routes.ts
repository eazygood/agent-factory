import type { FastifyInstance } from 'fastify';

import * as intakeMediator from '../mediators/intake-mediator.ts';
import { IntakeBodySchema, type IntakeBody } from './schemas/intake-schemas.ts';

const HTTP_OK = 200;
const HTTP_CREATED = 201;

export const registerIntakeRoutes = (app: FastifyInstance) => {
  app.post<{ Body: IntakeBody }>(
    '/intake/issues',
    { schema: { body: IntakeBodySchema } },
    async ({ body }, reply) => {
      const result = await intakeMediator.submitIssue({ db: app.db, intake: body });

      return reply.status(result.created ? HTTP_CREATED : HTTP_OK).send(result);
    },
  );
};
