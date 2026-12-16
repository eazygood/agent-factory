import { describe, expect, it } from 'vitest';

import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import type { ModelUsage } from '../../src/entities/model-usage.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  HEADLESS_WORKER,
  OTHER_WORKER,
  readRunRow,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';

const CHECK_VIOLATION = '23514';
// Above int32, so only a bigint column that is converted back to a number round-trips it.
const INPUT_TOKENS = 5_000_000_000;

const USAGE: ModelUsage = {
  inputTokens: INPUT_TOKENS,
  outputTokens: 1_200,
  cacheWrite5mTokens: 300,
  cacheWrite1hTokens: 40,
  cacheReadTokens: 9_000_000_000,
  modelCalls: 6,
  unknownCalls: 1,
  models: ['claude-sonnet-5-5', 'claude-haiku-4-5'],
  costUsd: 1.234567,
};

const FINAL_USAGE: ModelUsage = {
  ...USAGE,
  outputTokens: 2_400,
  modelCalls: 7,
  costUsd: 2.5,
};

describe('run usage writes', () => {
  const db = useMigratedDatabase();

  const owner = async () => {
    const { runId } = await startHeadlessRun({ db });

    return { db, runId, workerId: HEADLESS_WORKER };
  };

  const startedOwner = async () => {
    const lease = await owner();

    await runManager.recordAgentStart({ ...lease, billing: 'api_key' });

    return lease;
  };

  it('recordAgentStart then recordUsage then recordFinalUsage round-trip as numbers', async () => {
    const lease = await owner();

    const started = await runManager.recordAgentStart({ ...lease, billing: 'api_key' });

    expect(started?.usage).toEqual({
      ...EMPTY_USAGE,
      billing: 'api_key',
      agentStartedAt: expect.any(Date) as Date,
      usageUpdatedAt: null,
      usageFinalAt: null,
    });

    const live = await runManager.recordUsage({ ...lease, usage: USAGE });

    expect(live?.usage).toEqual({
      ...USAGE,
      billing: 'api_key',
      agentStartedAt: started?.usage?.agentStartedAt,
      usageUpdatedAt: expect.any(Date) as Date,
      usageFinalAt: null,
    });
    expect(typeof live?.usage?.inputTokens).toBe('number');
    expect(typeof live?.usage?.cacheReadTokens).toBe('number');
    expect(typeof live?.usage?.costUsd).toBe('number');
    expect(live?.usage?.costUsd).toBe(1.234567);
    expect(live?.usage?.models).toEqual(['claude-sonnet-5-5', 'claude-haiku-4-5']);

    const final = await runManager.recordFinalUsage({ ...lease, usage: FINAL_USAGE });

    expect(final?.usage).toEqual({
      ...FINAL_USAGE,
      billing: 'api_key',
      agentStartedAt: started?.usage?.agentStartedAt,
      usageUpdatedAt: expect.any(Date) as Date,
      usageFinalAt: expect.any(Date) as Date,
    });
    expect(final?.usage?.usageUpdatedAt?.getTime()).toBeGreaterThan(
      live?.usage?.usageUpdatedAt?.getTime() ?? Infinity,
    );
    expect(await runManager.findOne({ db, runId: lease.runId })).toEqual(final);
  });

  it('writes are absolute: a second write sets the totals instead of adding to them', async () => {
    const lease = await startedOwner();

    await runManager.recordUsage({ ...lease, usage: USAGE });
    const smaller = { ...EMPTY_USAGE, inputTokens: 7, modelCalls: 1, models: ['claude-haiku-4-5'] };
    const run = await runManager.recordUsage({ ...lease, usage: smaller });

    expect(run?.usage).toMatchObject(smaller);
  });

  it('a started run with no usage written yet reads as zeros, not as unpriced', async () => {
    const lease = await startedOwner();

    const run = await runManager.findOne({ db, runId: lease.runId });

    expect(run?.usage).toMatchObject({ ...EMPTY_USAGE, costUsd: 0, usageUpdatedAt: null });
    expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
      input_tokens: '0',
      output_tokens: '0',
      cache_write_5m_tokens: '0',
      cache_write_1h_tokens: '0',
      cache_read_tokens: '0',
      model_calls: 0,
      unknown_calls: 0,
      models: [],
      cost_usd: '0.000000',
      usage_updated_at: null,
    });
  });

  it('a null cost stays null and an empty models list stays an empty array', async () => {
    const lease = await startedOwner();

    const run = await runManager.recordUsage({
      ...lease,
      usage: { ...USAGE, models: [], costUsd: null },
    });

    expect(run?.usage).toMatchObject({ models: [], costUsd: null });
    expect((await runManager.findOne({ db, runId: lease.runId }))?.usage).toMatchObject({
      models: [],
      costUsd: null,
    });
    expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({ cost_usd: null });
  });

  it('every usage write returns null and changes nothing once the run is failed or owned by another worker', async () => {
    const lease = await startedOwner();

    await runManager.recordUsage({ ...lease, usage: USAGE });

    const writes = async ({ workerId }: { workerId: string }) => [
      await runManager.recordAgentStart({ ...lease, workerId, billing: 'subscription' }),
      await runManager.recordUsage({ ...lease, workerId, usage: FINAL_USAGE }),
      await runManager.recordFinalUsage({ ...lease, workerId, usage: FINAL_USAGE }),
    ];
    const beforeStranger = await readRunRow({ db, runId: lease.runId });

    expect(await writes({ workerId: OTHER_WORKER })).toEqual([null, null, null]);
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(beforeStranger);

    await runManager.updateOne({ db, runId: lease.runId, status: 'failed' });
    const beforeFailed = await readRunRow({ db, runId: lease.runId });

    expect(await writes({ workerId: HEADLESS_WORKER })).toEqual([null, null, null]);
    expect(await readRunRow({ db, runId: lease.runId })).toEqual(beforeFailed);
  });

  it('a run without agent_started_at maps to usage: null', async () => {
    const lease = await owner();

    const run = await runManager.findOne({ db, runId: lease.runId });

    expect(run?.usage).toBeNull();
    expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
      billing: null,
      agent_started_at: null,
      usage_updated_at: null,
      usage_final_at: null,
    });
  });

  it('the billing check rejects other values', async () => {
    const lease = await owner();

    await expect(
      runManager.recordAgentStart({ ...lease, billing: 'free' as 'api_key' }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      db('runs').where({ id: lease.runId }).update({ billing: 'free' }),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    expect((await readRunRow({ db, runId: lease.runId })).billing).toBeNull();

    const run = await runManager.recordAgentStart({ ...lease, billing: 'subscription' });

    expect(run?.usage?.billing).toBe('subscription');
  });
});
