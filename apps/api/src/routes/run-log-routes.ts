import type { FastifyInstance } from 'fastify';

import * as runLogMediator from '../mediators/run-log-mediator.ts';
import { RunParamsSchema, type RunParams } from './schemas/external-run-schemas.ts';

const LOG_CONTENT_TYPE = 'text/plain; charset=utf-8';
const NO_STORE = 'no-store';

// No API token: a link opened in the browser cannot carry a bearer header, so the Host guard is
// what protects this route. The log is agent output, so it is only ever sent as plain text;
// helmet already adds nosniff to every response.
export const registerRunLogRoutes = (app: FastifyInstance) => {
  app.get<{ Params: RunParams }>(
    '/runs/:runId/log',
    { schema: { params: RunParamsSchema } },
    async ({ params }, reply) => {
      const log = await runLogMediator.openRunLog({
        db: app.db,
        runLogs: app.runLogs,
        runId: params.runId,
      });

      // After the open, so a 404 above still goes out as the JSON envelope.
      return reply.type(LOG_CONTENT_TYPE).header('cache-control', NO_STORE).send(log);
    },
  );
};
