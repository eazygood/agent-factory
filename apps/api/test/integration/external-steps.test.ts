import { ApiErrorBodySchema, TicketTimelineSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { finishRun } from '../../src/managers/external-run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countRows } from '../support/db-reads.ts';
import {
  CHECK_STEP,
  EDIT_STEP,
  EXTERNAL_SESSION,
  FILE_STEP,
  intakeForAgent,
  postStepOverHttp,
  startClaimedRun,
} from '../support/external-run-fixtures.ts';

const UNKNOWN_RUN_ID = 99_999;
const TEXT_MAX_LENGTH = 500;
const AGENT_REPORTED = { source: 'agent_reported' };

type Row = Record<string, unknown>;

const REJECTED_STEPS: [string, object][] = [
  ['a run_finished type', { type: 'run_finished', message: 'Run finished' }],
  ['a run_claimed type', { type: 'run_claimed', message: 'Claimed by someone' }],
  ['an empty message', { ...FILE_STEP, message: '' }],
  ['a message past the limit', { ...FILE_STEP, message: 'm'.repeat(TEXT_MAX_LENGTH + 1) }],
  ['a NUL character', { ...FILE_STEP, message: 'before\u0000after' }],
  ['a check without a command', { type: 'check_ran', message: 'Ran', exitCode: 0 }],
  ['a check without an exit code', { ...CHECK_STEP, exitCode: undefined }],
  ['an exit code past 255', { ...CHECK_STEP, exitCode: 256 }],
  ['a negative exit code', { ...CHECK_STEP, exitCode: -1 }],
];

describe('reporting steps over HTTP', () => {
  const { app } = useApiApp();
  const db = () => app().db;
  const countAllEvents = () => countRows({ db: db(), table: DbTables.Events });
  const readStepEvents = () =>
    db()<Row>(DbTables.Events)
      .whereIn('type', ['file_inspected', 'edit_prepared', 'check_ran'])
      .orderBy('id');

  it('records the three step types as unsimulated events by the session', async () => {
    const { ticketId, runId } = await startClaimedRun({ app: app() });

    for (const body of [FILE_STEP, EDIT_STEP, CHECK_STEP]) {
      const response = await postStepOverHttp({ app: app(), runId, body });

      expect(response.statusCode).toBe(201);
      expect(response.json<{ eventId: number }>()).toEqual({
        eventId: expect.any(Number) as number,
      });
    }

    const common = {
      ticket_id: ticketId,
      run_id: runId,
      actor: EXTERNAL_SESSION,
      simulated: false,
    };

    expect(await readStepEvents()).toEqual([
      expect.objectContaining({
        ...common,
        type: 'file_inspected',
        message: FILE_STEP.message,
        payload: AGENT_REPORTED,
      }),
      expect.objectContaining({ ...common, type: 'edit_prepared', payload: AGENT_REPORTED }),
      expect.objectContaining({
        ...common,
        type: 'check_ran',
        payload: { ...AGENT_REPORTED, command: 'pnpm test', exitCode: 0 },
      }),
    ]);
  });

  it('stores only the server-built payload when the client sends one', async () => {
    const { runId } = await startClaimedRun({ app: app() });
    const forged = { ...FILE_STEP, payload: { source: 'factory', admin: true } };

    await postStepOverHttp({ app: app(), runId, body: forged });

    expect(await readStepEvents()).toEqual([expect.objectContaining({ payload: AGENT_REPORTED })]);
  });

  it('refuses a step on a run that was never claimed', async () => {
    const { runId } = await intakeForAgent({ db: db() });
    const before = await countAllEvents();

    const response = await postStepOverHttp({ app: app(), runId, body: FILE_STEP });

    expect(response.statusCode).toBe(409);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await countAllEvents()).toBe(before);
  });

  it('refuses a step on a finished run', async () => {
    const { runId } = await startClaimedRun({ app: app() });

    await finishRun({ db: db(), runId, status: 'succeeded' });
    const before = await countAllEvents();

    const response = await postStepOverHttp({ app: app(), runId, body: FILE_STEP });

    expect(response.statusCode).toBe(409);
    expect(await countAllEvents()).toBe(before);
  });

  it('answers 404 for a run that does not exist', async () => {
    const before = await countAllEvents();

    const response = await postStepOverHttp({ app: app(), runId: UNKNOWN_RUN_ID, body: FILE_STEP });

    expect(response.statusCode).toBe(404);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('not_found');
    expect(await countAllEvents()).toBe(before);
  });

  it.each(REJECTED_STEPS)('rejects %s with 400 and writes no event', async (_label, body) => {
    const { runId } = await startClaimedRun({ app: app() });
    const before = await countAllEvents();

    const response = await postStepOverHttp({ app: app(), runId, body });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await countAllEvents()).toBe(before);
  });

  it('exposes the payload on the ticket timeline so the web can read the source', async () => {
    const { ticketId, runId } = await startClaimedRun({ app: app() });

    await postStepOverHttp({ app: app(), runId, body: CHECK_STEP });

    const response = await app().inject({ method: 'GET', url: `/api/tickets/${ticketId}` });
    const { events } = TicketTimelineSchema.parse(response.json());

    expect(events.find((event) => event.type === 'check_ran')).toMatchObject({
      simulated: false,
      payload: { ...AGENT_REPORTED, command: 'pnpm test', exitCode: 0 },
    });
  });
});
