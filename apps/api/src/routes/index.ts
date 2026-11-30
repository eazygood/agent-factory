import type { FastifyInstance } from 'fastify';

import { registerHealthRoutes } from './health-routes.ts';
import { registerIntakeRoutes } from './intake-routes.ts';

export const registerRoutes = (app: FastifyInstance) => {
  registerHealthRoutes(app);
  registerIntakeRoutes(app);

  return Promise.resolve();
};
