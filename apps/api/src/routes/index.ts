import type { FastifyInstance } from 'fastify';

import { registerExternalRunRoutes } from './external-run-routes.ts';
import { registerHealthRoutes } from './health-routes.ts';
import { registerIntakeRoutes } from './intake-routes.ts';
import { registerRepoRoutes } from './repo-routes.ts';
import { registerTicketRoutes } from './ticket-routes.ts';

export const registerRoutes = (app: FastifyInstance) => {
  registerHealthRoutes(app);
  registerExternalRunRoutes(app);
  registerIntakeRoutes(app);
  registerRepoRoutes(app);
  registerTicketRoutes(app);

  return Promise.resolve();
};
