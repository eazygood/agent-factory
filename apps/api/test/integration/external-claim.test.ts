import { ApiErrorBodySchema, BoardSchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countEvents } from '../support/db-reads.ts';
import {
  EXTERNAL_AGENT,
  EXTERNAL_SESSION,
  claimOverHttp,
  intakeForAgent,
} from '../support/external-run-fixtures.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';

const CONCURRENT_CLAIMS = 8;
const UNKNOWN_ID = 999;

type Row = Record<string, unknown>;

describe('claiming a ticket run over HTTP', () => {
  const { app } = useApiApp();
  const db = () => app().db;
  const readRun = (runId: number) => db()<Row>(DbTables.Runs).where({ id: runId }).first();
  const readErrorCode = (body: unknown) => ApiErrorBodySchema.parse(body).error.code;

  it('claims the reserved run for the session', async () => {
    const { ticketId, runId } = await intakeForAgent({ db: db() });

    const response = await claimOverHttp({ app: app(), ticketId });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ runId: number }>()).toEqual({ runId });
    expect(await readRun(runId)).toMatchObject({
      status: 'running',
      worker_id: EXTERNAL_SESSION,
      agent: EXTERNAL_AGENT,
      claimed_at: expect.any(Date) as Date,
    });
    expect(await db()<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      stage: 'in_progress',
    });
    expect(await db()<Row>(DbTables.Events).where({ type: 'run_claimed' })).toEqual([
      expect.objectContaining({
        ticket_id: ticketId,
        run_id: runId,
        actor: EXTERNAL_SESSION,
        simulated: false,
        message: `Claimed by ${EXTERNAL_SESSION}`,
        payload: { agent: EXTERNAL_AGENT },
      }),
    ]);
  });

  it('answers a second claim with 409 and records no second claim', async () => {
    const { ticketId } = await intakeForAgent({ db: db() });

    await claimOverHttp({ app: app(), ticketId });

    const second = await claimOverHttp({ app: app(), ticketId, sessionId: 'claude-other' });

    expect(second.statusCode).toBe(409);
    expect(readErrorCode(second.json())).toBe('invalid_request');
    expect(await countEvents({ db: db(), type: 'run_claimed' })).toBe(1);
  });

  it('lets exactly one of many concurrent claims win', async () => {
    const { ticketId } = await intakeForAgent({ db: db() });

    const responses = await Promise.all(
      Array.from({ length: CONCURRENT_CLAIMS }, (_unused, index) =>
        claimOverHttp({ app: app(), ticketId, sessionId: `claude-${index}` }),
      ),
    );

    const statuses = responses.map((response) => response.statusCode).sort();

    expect(statuses).toEqual([200, ...Array<number>(CONCURRENT_CLAIMS - 1).fill(409)]);
    expect(await countEvents({ db: db(), type: 'run_claimed' })).toBe(1);
  });

  it('refuses a queued run that is not reserved for any agent', async () => {
    const { ticketId } = await intakeIssue({ db: db(), intake: sampleIntake() });

    const response = await claimOverHttp({ app: app(), ticketId });

    expect(response.statusCode).toBe(409);
    expect(await db()<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
  });

  it('refuses a run reserved for another agent', async () => {
    const { ticketId, runId } = await intakeForAgent({ db: db(), agent: 'other-agent' });

    const response = await claimOverHttp({ app: app(), ticketId });

    expect(response.statusCode).toBe(409);
    expect(await readRun(runId)).toMatchObject({ status: 'queued', agent: 'other-agent' });
  });

  it('answers 409 for a ticket that does not exist', async () => {
    const response = await claimOverHttp({ app: app(), ticketId: UNKNOWN_ID });

    expect(response.statusCode).toBe(409);
  });

  it.each([
    ['the reserved simulated agent', { agent: 'simulated', sessionId: EXTERNAL_SESSION }],
    ['a missing session id', { agent: EXTERNAL_AGENT }],
    ['a session id with a space', { agent: EXTERNAL_AGENT, sessionId: 'claude ab12' }],
  ])('rejects %s with 400 and leaves the run queued', async (_label, payload) => {
    const { ticketId, runId } = await intakeForAgent({ db: db() });

    const response = await app().inject({
      method: 'POST',
      url: `/api/tickets/${ticketId}/claim`,
      payload,
    });

    expect(response.statusCode).toBe(400);
    expect(readErrorCode(response.json())).toBe('invalid_request');
    expect(await readRun(runId)).toMatchObject({ status: 'queued' });
  });

  it('shows the claimed run on the board as a real agent in progress', async () => {
    const { ticketId } = await intakeForAgent({ db: db() });

    await claimOverHttp({ app: app(), ticketId });

    const board = BoardSchema.parse(
      (await app().inject({ method: 'GET', url: '/api/tickets' })).json(),
    );

    expect(board.tickets).toEqual([
      expect.objectContaining({
        id: ticketId,
        stage: 'in_progress',
        currentRun: expect.objectContaining({
          status: 'running',
          agent: EXTERNAL_AGENT,
          simulated: false,
          workerId: EXTERNAL_SESSION,
        }) as unknown,
      }),
    ]);
  });
});
