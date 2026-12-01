import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeAgent } from './fake-agent.ts';
import { sampleIntake } from './intake-fixtures.ts';

export const EXTERNAL_AGENT = 'claude-code';
export const EXTERNAL_SESSION = 'claude-ab12';
const SIMULATED_WORKER = 'worker-a1f3';
const SAMPLE_ISSUE_NUMBER = 12;

export const intakeForAgent = async ({
  db,
  number = SAMPLE_ISSUE_NUMBER,
  agent = EXTERNAL_AGENT,
}: {
  db: Knex;
  number?: number;
  agent?: string;
}): Promise<{ ticketId: number; runId: number }> => {
  const { ticketId } = await intakeIssue({ db, intake: { ...sampleIntake({ number }), agent } });
  const run = await db(DbTables.Runs).where({ ticket_id: ticketId }).first<{ id: number }>('id');

  return { ticketId, runId: run.id };
};

// A run the built-in worker took, to check that the external endpoints leave it alone.
export const claimSimulatedRun = async ({
  db,
}: {
  db: Knex;
}): Promise<{ ticketId: number; runId: number }> => {
  const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });
  const claimed = await claimNextRun({ db, workerId: SIMULATED_WORKER, agent: fakeAgent() });

  return { ticketId, runId: claimed!.run.id };
};

export const claimOverHttp = ({
  app,
  ticketId,
  agent = EXTERNAL_AGENT,
  sessionId = EXTERNAL_SESSION,
}: {
  app: FastifyInstance;
  ticketId: number;
  agent?: string;
  sessionId?: string;
}) =>
  app.inject({
    method: 'POST',
    url: `/api/tickets/${ticketId}/claim`,
    payload: { agent, sessionId },
  });

export const FILE_STEP = { type: 'file_inspected', message: 'Read src/map-limit.ts' };
export const EDIT_STEP = { type: 'edit_prepared', message: 'Keep results in input order' };
export const CHECK_STEP = {
  type: 'check_ran',
  message: 'Ran the unit tests',
  command: 'pnpm test',
  exitCode: 0,
};

export const startClaimedRun = async ({
  app,
}: {
  app: FastifyInstance;
}): Promise<{ ticketId: number; runId: number }> => {
  const reserved = await intakeForAgent({ db: app.db });

  await claimOverHttp({ app, ticketId: reserved.ticketId });

  return reserved;
};

export const postStepOverHttp = ({
  app,
  runId,
  body,
}: {
  app: FastifyInstance;
  runId: number;
  body: object;
}) => app.inject({ method: 'POST', url: `/api/runs/${runId}/steps`, payload: body });

export const finishOverHttp = ({
  app,
  runId,
  status = 'succeeded',
}: {
  app: FastifyInstance;
  runId: number;
  status?: string;
}) => app.inject({ method: 'POST', url: `/api/runs/${runId}/finish`, payload: { status } });
