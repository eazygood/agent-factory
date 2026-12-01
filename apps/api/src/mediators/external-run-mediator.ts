import type { Knex } from 'knex';

import type { AgentStepReport } from '../entities/external-run.ts';
import * as externalRunManager from '../managers/external-run-manager.ts';

export const claimTicketRun = async ({
  db,
  ticketId,
  agent,
  sessionId,
}: {
  db: Knex;
  ticketId: number;
  agent: string;
  sessionId: string;
}): Promise<{ runId: number }> => {
  const run = await externalRunManager.claimRun({ db, ticketId, agent, sessionId });

  return { runId: run.id };
};

export const reportRunStep = async ({
  db,
  runId,
  step,
}: {
  db: Knex;
  runId: number;
  step: AgentStepReport;
}): Promise<{ eventId: number }> => {
  const eventId = await externalRunManager.reportStep({ db, runId, step });

  return { eventId };
};

export const finishRun = async ({
  db,
  runId,
  status,
}: {
  db: Knex;
  runId: number;
  status: 'succeeded' | 'failed';
}): Promise<{ runId: number; status: 'succeeded' | 'failed' }> => {
  await externalRunManager.finishRun({ db, runId, status });

  return { runId, status };
};
