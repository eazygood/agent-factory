import { beforeEach, describe, expect, it } from 'vitest';

import { API_TOKEN_ENV } from '../support/api-token.ts';
import { useApiApp } from '../support/api-app.ts';
import { patchRepoConfig } from '../support/repo-config-request.ts';
import {
  CONFIG_REPO,
  DEFAULT_BUDGET_VIEW,
  readStoredBudgets,
  readStoredConfig,
  seedConfigRepo,
  storeConfig,
} from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const UNIT_CHECK = { name: 'unit', command: 'pnpm test' };

type BudgetView = {
  runCap: number;
  runCapIsDefault: boolean;
  monthlyBudget: number;
  monthlyBudgetIsDefault: boolean;
};

describe('PATCH /api/repos/:repoId/config, budgets', () => {
  const { app } = useApiApp({ env: API_TOKEN_ENV });
  let repoId: number;

  beforeEach(async () => {
    repoId = (await seedConfigRepo({ db: app().db })).id;
  });

  const patch = ({ payload }: { payload: object }) =>
    patchRepoConfig({ app: app(), repoId, payload });
  const storedBudgets = () => readStoredBudgets({ db: app().db, repoId });

  it('sets and resets a run cap', async () => {
    const set = await patch({ payload: { runCap: 5 } });

    expect(set.statusCode).toBe(200);
    expect(set.json<BudgetView>()).toMatchObject({ runCap: 5, runCapIsDefault: false });
    expect(await storedBudgets()).toEqual({ runCap: 5, monthlyBudget: null });

    const reset = await patch({ payload: { runCap: null } });

    expect(reset.statusCode).toBe(200);
    expect(reset.json<BudgetView>()).toMatchObject({ runCap: 2, runCapIsDefault: true });
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: null });
  });

  it('sets and resets a monthly budget', async () => {
    const set = await patch({ payload: { monthlyBudget: 40 } });

    expect(set.json<BudgetView>()).toMatchObject({
      monthlyBudget: 40,
      monthlyBudgetIsDefault: false,
    });
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: 40 });

    const reset = await patch({ payload: { monthlyBudget: null } });

    expect(reset.json<BudgetView>()).toMatchObject({
      monthlyBudget: 25,
      monthlyBudgetIsDefault: true,
    });
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: null });
  });

  it('reports the defaults for a repo that never set a cap or a budget', async () => {
    const response = await patch({ payload: { allow: ['alice'] } });

    expect(response.json()).toEqual({
      repoId,
      allowedSenders: ['alice', OWNER],
      checks: [],
      allowedHosts: [],
      ...DEFAULT_BUDGET_VIEW,
    });
  });

  it('changes one budget field and leaves the other as it was', async () => {
    await patch({ payload: { runCap: 5, monthlyBudget: 40 } });

    const resetBudget = await patch({ payload: { monthlyBudget: null } });

    expect(resetBudget.json<BudgetView>()).toMatchObject({
      runCap: 5,
      runCapIsDefault: false,
      monthlyBudget: 25,
      monthlyBudgetIsDefault: true,
    });
    expect(await storedBudgets()).toEqual({ runCap: 5, monthlyBudget: null });

    await patch({ payload: { monthlyBudget: 60 } });
    const resetCap = await patch({ payload: { runCap: null } });

    expect(resetCap.json<BudgetView>()).toMatchObject({
      runCap: 2,
      runCapIsDefault: true,
      monthlyBudget: 60,
      monthlyBudgetIsDefault: false,
    });
    expect(await storedBudgets()).toEqual({ runCap: null, monthlyBudget: 60 });
  });

  it('leaves the allowlist and the checks untouched when only a budget is patched', async () => {
    await storeConfig({
      db: app().db,
      repoId,
      allowedSenders: ['zed', 'alice'],
      checks: [UNIT_CHECK],
    });

    const response = await patch({ payload: { runCap: 5 } });

    expect(response.json()).toMatchObject({
      allowedSenders: ['zed', 'alice'],
      checks: [UNIT_CHECK],
    });
    expect(await readStoredConfig({ db: app().db, repoId })).toMatchObject({
      allowed_senders: ['zed', 'alice'],
      checks: [UNIT_CHECK],
    });
  });

  it('leaves the budgets untouched when only the allowlist or the checks are patched', async () => {
    await patch({ payload: { runCap: 5, monthlyBudget: 40 } });

    await patch({ payload: { allow: ['alice'] } });
    await patch({ payload: { checks: [UNIT_CHECK] } });

    expect(await storedBudgets()).toEqual({ runCap: 5, monthlyBudget: 40 });
  });

  it('applies budgets together with the allowlist and the checks from one request', async () => {
    const response = await patch({
      payload: { allow: ['alice'], checks: [UNIT_CHECK], runCap: 3, monthlyBudget: 30 },
    });

    expect(response.json()).toEqual({
      repoId,
      allowedSenders: ['alice', OWNER],
      checks: [UNIT_CHECK],
      allowedHosts: [],
      runCap: 3,
      runCapIsDefault: false,
      monthlyBudget: 30,
      monthlyBudgetIsDefault: false,
      currency: 'USD',
    });
  });

  it.each([
    ['a run cap reset', { runCap: null }],
    ['a monthly budget reset', { monthlyBudget: null }],
  ])('accepts %s as the only change in the body', async (_name, payload) => {
    const response = await patch({ payload });

    expect(response.statusCode).toBe(200);
  });
});
