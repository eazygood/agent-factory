import { setTimeout as sleep } from 'node:timers/promises';

import { ApiErrorBodySchema, BoardSchema } from '@agent-factory/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { workNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countEvents, eventTypesOf } from '../support/db-reads.ts';
import {
  CHECK_STEP,
  EDIT_STEP,
  FILE_STEP,
  claimOverHttp,
  finishOverHttp,
  intakeForAgent,
  postStepOverHttp,
  startClaimedRun,
} from '../support/external-run-fixtures.ts';

const UNKNOWN_RUN_ID = 99_999;
const CONCURRENT_FINISHES = 2;
const LOCK_WAIT_MS = 200;

type Row = Record<string, unknown>;

describe('finishing a run over HTTP', () => {
  const { app } = useApiApp();
  const db = () => app().db;
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const readFinishEvents = () => db()<Row>(DbTables.Events).where({ type: 'run_finished' });

  it('records the whole lifecycle of a reserved run the simulated worker leaves alone', async () => {
    const { ticketId, runId } = await intakeForAgent({ db: db() });
    const simulated = createSimulatedAgent({ stepDelayMs: 0 });

    expect(await workNextRun({ db: db(), agent: simulated, workerId: 'worker-a', logger })).toBe(
      false,
    );
    await claimOverHttp({ app: app(), ticketId });
    for (const body of [FILE_STEP, EDIT_STEP, CHECK_STEP]) {
      await postStepOverHttp({ app: app(), runId, body });
    }

    const response = await finishOverHttp({ app: app(), runId, status: 'succeeded' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ runId, status: 'succeeded' });
    expect(await db()<Row>(DbTables.Runs).where({ id: runId }).first()).toMatchObject({
      status: 'succeeded',
      finished_at: expect.any(Date) as Date,
    });
    expect(await db()<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'done',
    });
    expect(await eventTypesOf({ db: db(), ticketId })).toEqual([
      'ticket_created',
      'run_queued',
      'run_claimed',
      'file_inspected',
      'edit_prepared',
      'check_ran',
      'run_finished',
    ]);
    expect(await readFinishEvents()).toEqual([
      expect.objectContaining({
        message: 'Run finished: agent reported success',
        simulated: false,
        payload: { source: 'agent_reported' },
      }),
    ]);
  });

  it('moves the card to failed when the agent reports failure', async () => {
    const { ticketId, runId } = await startClaimedRun({ app: app() });

    const response = await finishOverHttp({ app: app(), runId, status: 'failed' });
    const board = BoardSchema.parse(
      (await app().inject({ method: 'GET', url: '/api/tickets' })).json(),
    );

    expect(response.json()).toEqual({ runId, status: 'failed' });
    expect(await readFinishEvents()).toEqual([
      expect.objectContaining({ message: 'Run finished: agent reported failure' }),
    ]);
    expect(board.tickets).toEqual([expect.objectContaining({ id: ticketId, stage: 'failed' })]);
  });

  it('answers a second finish with 409', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    await finishOverHttp({ app: app(), runId });

    const second = await finishOverHttp({ app: app(), runId });

    expect(second.statusCode).toBe(409);
    expect(ApiErrorBodySchema.parse(second.json()).error.code).toBe('invalid_request');
    expect(await countEvents({ db: db(), type: 'run_finished' })).toBe(1);
  });

  it('lets one of two simultaneous finishes win and records one run_finished', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    const responses = await Promise.all(
      Array.from({ length: CONCURRENT_FINISHES }, () => finishOverHttp({ app: app(), runId })),
    );

    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(await countEvents({ db: db(), type: 'run_finished' })).toBe(1);
  });

  // A transaction stands in for a finish in flight: it holds the run row's lock, so the only
  // thing that can keep the step waiting is the step's own FOR UPDATE.
  it('holds a step behind a finish in flight, then refuses it', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    const { settledWhileLocked, step } = await db().transaction(async (finishing) => {
      await finishing(DbTables.Runs).where({ id: runId }).forUpdate().first();

      const pending = postStepOverHttp({ app: app(), runId, body: FILE_STEP });
      const settled = await Promise.race([
        pending.then(() => true),
        sleep(LOCK_WAIT_MS).then(() => false),
      ]);

      await finishing(DbTables.Runs).where({ id: runId }).update({ status: 'succeeded' });

      return { settledWhileLocked: settled, step: pending };
    });

    expect(settledWhileLocked).toBe(false);
    expect((await step).statusCode).toBe(409);
    expect(await countEvents({ db: db(), type: 'file_inspected' })).toBe(0);
  });

  it('refuses a step after the run finished', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    await finishOverHttp({ app: app(), runId });

    const response = await postStepOverHttp({ app: app(), runId, body: FILE_STEP });

    expect(response.statusCode).toBe(409);
  });

  it('refuses to finish a run that was never claimed', async () => {
    const { runId } = await intakeForAgent({ db: db() });

    const response = await finishOverHttp({ app: app(), runId });

    expect(response.statusCode).toBe(409);
    expect(await db()<Row>(DbTables.Runs).where({ id: runId }).first()).toMatchObject({
      status: 'queued',
    });
  });

  it('answers 404 for an unknown run and 400 for an unknown status', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    const unknown = await finishOverHttp({ app: app(), runId: UNKNOWN_RUN_ID });
    const cancelled = await finishOverHttp({ app: app(), runId, status: 'cancelled' });

    expect(unknown.statusCode).toBe(404);
    expect(cancelled.statusCode).toBe(400);
    expect(await countEvents({ db: db(), type: 'run_finished' })).toBe(0);
  });
});
