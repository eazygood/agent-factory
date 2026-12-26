import type { FastifyInstance } from 'fastify';

import type { AppConfig } from '../config/index.ts';
import * as boardMediator from '../mediators/board-mediator.ts';
import * as repoConfigMediator from '../mediators/repo-config-mediator.ts';
import { requireApiToken } from './api-token.ts';
import {
  RepoConfigParamsSchema,
  RepoConfigPatchSchema,
  type RepoConfigBody,
  type RepoConfigParams,
} from './schemas/repo-config-schemas.ts';

export const registerRepoRoutes = (
  app: FastifyInstance,
  { apiToken }: { apiToken: AppConfig['apiToken'] },
) => {
  app.get('/repos', () => boardMediator.listRepos({ db: app.db }));

  app.get<{ Params: RepoConfigParams }>(
    '/repos/:repoId/config',
    {
      preValidation: requireApiToken({ token: apiToken }),
      schema: { params: RepoConfigParamsSchema },
    },
    ({ params }) => repoConfigMediator.findRepoConfig({ db: app.db, repoId: params.repoId }),
  );

  app.patch<{ Params: RepoConfigParams; Body: RepoConfigBody }>(
    '/repos/:repoId/config',
    {
      preValidation: requireApiToken({ token: apiToken }),
      schema: { params: RepoConfigParamsSchema, body: RepoConfigPatchSchema },
    },
    ({ params, body }) =>
      repoConfigMediator.updateRepoConfig({ db: app.db, repoId: params.repoId, patch: body }),
  );
};
