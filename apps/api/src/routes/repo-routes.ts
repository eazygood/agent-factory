import type { FastifyInstance } from 'fastify';

import * as boardMediator from '../mediators/board-mediator.ts';

export const registerRepoRoutes = (app: FastifyInstance) => {
  app.get('/repos', () => boardMediator.listRepos({ db: app.db }));
};
