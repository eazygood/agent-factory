import type { FastifyInstance } from 'fastify';

import type { AppConfig } from '../config/index.ts';
import { registerExternalRunRoutes } from './external-run-routes.ts';
import { githubWebhookPlugin } from './github-webhook-routes.ts';
import { registerHealthRoutes } from './health-routes.ts';
import { registerIntakeRoutes } from './intake-routes.ts';
import { registerRepoRoutes } from './repo-routes.ts';
import { registerTicketRoutes } from './ticket-routes.ts';

export const registerRoutes = async (
  app: FastifyInstance,
  { github }: { github: AppConfig['github'] },
) => {
  registerHealthRoutes(app);
  registerExternalRunRoutes(app);
  registerIntakeRoutes(app);
  registerRepoRoutes(app);
  registerTicketRoutes(app);

  // Without a secret there is nothing to verify a delivery against, so the route does not exist.
  if (github) {
    await app.register(githubWebhookPlugin, { github });
  }
};
