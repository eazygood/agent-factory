import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  API_TOKEN_ENV,
  NO_API_TOKEN_ENV,
  TEST_API_TOKEN,
  WRONG_API_TOKEN,
  bearer,
} from '../support/api-token.ts';
import { useApiApp } from '../support/api-app.ts';
import { patchRepoConfig } from '../support/repo-config-request.ts';
import {
  CONFIG_REPO,
  readStoredConfig,
  seedConfigRepo,
  storeConfig,
} from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const LONG_AGO = new Date('2020-01-01T00:00:00Z');
const PAYLOAD = { allow: ['alice'] };
const UNTOUCHED = { allowed_senders: [OWNER], checks: [], updated_at: LONG_AGO };

const refused = [
  ['no authorization header', null],
  ['an empty authorization header', ''],
  ['the token without the Bearer scheme', TEST_API_TOKEN],
  ['the Basic scheme', `Basic ${TEST_API_TOKEN}`],
  ['a wrong token of the same length', bearer({ token: WRONG_API_TOKEN })],
  ['a shorter wrong token', bearer({ token: 'short' })],
  ['a longer wrong token', bearer({ token: `${TEST_API_TOKEN}-extra` })],
] as const;

describe('PATCH /api/repos/:repoId/config authorization', () => {
  describe('with FACTORY_API_TOKEN set', () => {
    const { app } = useApiApp({ env: API_TOKEN_ENV });
    let repoId: number;

    beforeEach(async () => {
      repoId = (await seedConfigRepo({ db: app().db })).id;
      await storeConfig({ db: app().db, repoId, updatedAt: LONG_AGO });
    });

    const stored = () => readStoredConfig({ db: app().db, repoId });

    it.each(refused)('answers 401 and changes nothing with %s', async (_name, authorization) => {
      const response = await patchRepoConfig({
        app: app(),
        repoId,
        payload: PAYLOAD,
        authorization,
      });

      expect(response.statusCode).toBe(401);
      expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('unauthorized');
      expect(await stored()).toEqual(UNTOUCHED);
    });

    it('answers 401 before it validates the body or the repo id', async () => {
      const badBody = await patchRepoConfig({
        app: app(),
        repoId,
        payload: {},
        authorization: null,
      });
      const badId = await patchRepoConfig({
        app: app(),
        repoId: 'abc',
        payload: PAYLOAD,
        authorization: null,
      });

      expect([badBody.statusCode, badId.statusCode]).toEqual([401, 401]);
    });

    it('answers 200 and stores the change with the right token', async () => {
      const response = await patchRepoConfig({ app: app(), repoId, payload: PAYLOAD });

      expect(response.statusCode).toBe(200);
      expect((await stored()).allowed_senders).toEqual(['alice', OWNER]);
    });

    it('refuses a cross-site PATCH with 403 even with the right token, and changes nothing', async () => {
      const response = await patchRepoConfig({
        app: app(),
        repoId,
        headers: { 'sec-fetch-site': 'cross-site' },
        payload: PAYLOAD,
      });

      expect(response.statusCode).toBe(403);
      expect(await stored()).toEqual(UNTOUCHED);
    });

    it.each(refused)('answers 401 to GET config with %s', async (_name, authorization) => {
      const response = await app().inject({
        method: 'GET',
        url: `/api/repos/${repoId}/config`,
        headers: authorization === null ? {} : { authorization },
      });

      expect(response.statusCode).toBe(401);
    });

    it('answers 200 to GET config with the right token', async () => {
      const response = await app().inject({
        method: 'GET',
        url: `/api/repos/${repoId}/config`,
        headers: { authorization: bearer({ token: TEST_API_TOKEN }) },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ repoId, allowedSenders: [OWNER] });
    });

    it('answers 404 to GET config for an unknown repo', async () => {
      const response = await app().inject({
        method: 'GET',
        url: '/api/repos/999999/config',
        headers: { authorization: bearer({ token: TEST_API_TOKEN }) },
      });

      expect(response.statusCode).toBe(404);
    });

    it('does not ask for the token on reads', async () => {
      const response = await app().inject({ method: 'GET', url: '/api/repos' });

      expect(response.statusCode).toBe(200);
    });
  });

  describe('with GitHub not configured, so no token', () => {
    const { app } = useApiApp({ env: NO_API_TOKEN_ENV });
    let repoId: number;

    beforeEach(async () => {
      repoId = (await seedConfigRepo({ db: app().db })).id;
    });

    it('keeps the route closed even for a request that sends a token', async () => {
      const response = await patchRepoConfig({ app: app(), repoId, payload: PAYLOAD });

      expect(response.statusCode).toBe(401);
      expect((await readStoredConfig({ db: app().db, repoId })).allowed_senders).toEqual([OWNER]);
    });

    it('keeps the route closed for a request that sends none', async () => {
      const response = await patchRepoConfig({
        app: app(),
        repoId,
        payload: PAYLOAD,
        authorization: null,
      });

      expect(response.statusCode).toBe(401);
    });

    it('keeps the route closed for a bare "Bearer " header', async () => {
      const response = await patchRepoConfig({
        app: app(),
        repoId,
        payload: PAYLOAD,
        authorization: 'Bearer ',
      });

      expect(response.statusCode).toBe(401);
    });
  });
});
