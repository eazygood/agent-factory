import type { FastifyInstance } from 'fastify';

import { TEST_API_TOKEN, bearer } from './api-token.ts';

// A null authorization leaves the header out; undefined sends the valid default.
export const patchRepoConfig = ({
  app,
  repoId,
  payload,
  authorization,
  headers = {},
}: {
  app: FastifyInstance;
  repoId: number | string;
  payload: object;
  authorization?: string | null;
  headers?: Record<string, string>;
}) => {
  const credential =
    authorization === undefined ? bearer({ token: TEST_API_TOKEN }) : authorization;

  return app.inject({
    method: 'PATCH',
    url: `/api/repos/${repoId}/config`,
    headers: { ...(credential === null ? {} : { authorization: credential }), ...headers },
    payload,
  });
};
