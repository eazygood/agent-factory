import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countRows } from '../support/db-reads.ts';
import {
  FILE_STEP,
  claimSimulatedRun,
  finishOverHttp,
  postStepOverHttp,
} from '../support/external-run-fixtures.ts';

type Row = Record<string, unknown>;

describe('a run the simulated worker owns', () => {
  const { app } = useApiApp();
  const db = () => app().db;
  const countAllEvents = () => countRows({ db: db(), table: DbTables.Events });
  const readRun = (runId: number) => db()<Row>(DbTables.Runs).where({ id: runId }).first();

  it('refuses a step from the external endpoint and writes no event', async () => {
    const { runId } = await claimSimulatedRun({ db: db() });
    const before = await countAllEvents();

    const response = await postStepOverHttp({ app: app(), runId, body: FILE_STEP });

    expect(response.statusCode).toBe(409);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await countAllEvents()).toBe(before);
  });

  it('refuses a finish from the external endpoint and leaves the run running', async () => {
    const { runId } = await claimSimulatedRun({ db: db() });
    const before = await countAllEvents();

    const response = await finishOverHttp({ app: app(), runId });

    expect(response.statusCode).toBe(409);
    expect(await readRun(runId)).toMatchObject({ status: 'running', finished_at: null });
    expect(await countAllEvents()).toBe(before);
  });
});
