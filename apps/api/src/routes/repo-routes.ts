import type { FastifyInstance } from 'fastify';

import * as boardMediator from '../mediators/board-mediator.ts';
import * as repoConfigMediator from '../mediators/repo-config-mediator.ts';
import {
  RepoConfigParamsSchema,
  RepoConfigPatchSchema,
  type RepoConfigBody,
  type RepoConfigParams,
} from './schemas/repo-config-schemas.ts';

export const registerRepoRoutes = (app: FastifyInstance) => {
  app.get('/repos', () => boardMediator.listRepos({ db: app.db }));

  app.patch<{ Params: RepoConfigParams; Body: RepoConfigBody }>(
    '/repos/:repoId/config',
    { schema: { params: RepoConfigParamsSchema, body: RepoConfigPatchSchema } },
    ({ params, body }) =>
      repoConfigMediator.updateRepoConfig({ db: app.db, repoId: params.repoId, patch: body }),
  );
};
