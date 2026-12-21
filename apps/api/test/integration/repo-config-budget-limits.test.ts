import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { API_TOKEN_ENV } from '../support/api-token.ts';
import { useApiApp } from '../support/api-app.ts';
import { patchRepoConfig } from '../support/repo-config-request.ts';
import {
  CONFIG_REPO,
  readStoredBudgets,
  readStoredConfig,
  seedConfigRepo,
  storeConfig,
} from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const LONG_AGO = new Date('2020-01-01T00:00:00Z');
const UNIT_CHECK = { name: 'unit', command: 'pnpm test' };

type BudgetView = { runCap: number; monthlyBudget: number };

describe('PATCH /api/repos/:repoId/config, budget limits', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  let repoId: number;

  beforeEach(async () => {
    repoId = (await seedConfigRepo({ db: app().db })).id;
  });

  const patch = ({ payload }: { payload: object }) =>
    patchRepoConfig({ app: app(), repoId, payload });
  const storedBudgets = () => readStoredBudgets({ db: app().db, repoId });

  it.each([0.25, 0.29, 0.3, 1.15, 2.05, 5.1, 40, 99.99, 100])(
    'accepts the run cap of %s dollars',
    async (runCap) => {
      const response = await patch({ payload: { runCap } });

      expect(response.statusCode).toBe(200);
      expect(response.json<BudgetView>().runCap).toBe(runCap);
      expect((await storedBudgets()).runCap).toBe(runCap);
    },
  );

  it.each([0.01, 0.29, 2.05, 4.35, 5.1, 40, 999.99, 1000])(
    'accepts the monthly budget of %s dollars',
    async (monthlyBudget) => {
      const response = await patch({ payload: { monthlyBudget } });

      expect(response.statusCode).toBe(200);
      expect(response.json<BudgetView>().monthlyBudget).toBe(monthlyBudget);
      expect((await storedBudgets()).monthlyBudget).toBe(monthlyBudget);
    },
  );

  it.each([
    ['a run cap below the minimum reservation', { runCap: 0.1 }],
    ['a run cap just below the minimum reservation', { runCap: 0.24 }],
    ['a run cap of zero', { runCap: 0 }],
    ['a negative run cap', { runCap: -1 }],
    ['a run cap above the maximum', { runCap: 100.01 }],
    ['a sub-cent run cap', { runCap: 0.001 }],
    ['a run cap with a fraction of a cent', { runCap: 1.005 }],
    ['a run cap given as text', { runCap: '5' }],
    ['a monthly budget of zero, which the database refuses too', { monthlyBudget: 0 }],
    ['a monthly budget below one cent', { monthlyBudget: 0.001 }],
    ['a negative monthly budget', { monthlyBudget: -5 }],
    ['a monthly budget above the maximum', { monthlyBudget: 1000.01 }],
    ['a monthly budget with a fraction of a cent', { monthlyBudget: 1.005 }],
    ['a monthly budget given as text', { monthlyBudget: '25' }],
    ['a valid run cap next to an invalid monthly budget', { runCap: 5, monthlyBudget: -1 }],
    ['a valid allowlist next to an invalid run cap', { allow: ['alice'], runCap: 0.1 }],
  ])('rejects %s with 400 and changes nothing', async (_name, payload) => {
    await storeConfig({ db: app().db, repoId, checks: [UNIT_CHECK], updatedAt: LONG_AGO });

    const response = await patch({ payload });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: null });
    expect(await readStoredConfig({ db: app().db, repoId })).toEqual({
      allowed_senders: [OWNER],
      checks: [UNIT_CHECK],
      updated_at: LONG_AGO,
    });
  });
});
