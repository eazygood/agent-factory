import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeAgent } from './fake-agent.ts';
import { sampleIntake } from './intake-fixtures.ts';

export const HEADLESS_WORKER = 'headless-a1f3';
export const OTHER_WORKER = 'headless-b2e4';
export const LEASE_MS = 60_000;

const SAMPLE_ISSUE_NUMBER = 12;

type Row = Record<string, unknown>;

// A run reserved for the headless agent and claimed by it, so it is `running` with a heartbeat.
export const startHeadlessRun = async ({
  db,
  number = SAMPLE_ISSUE_NUMBER,
  workerId = HEADLESS_WORKER,
}: {
  db: Knex;
  number?: number;
  workerId?: string;
}): Promise<{ ticketId: number; runId: number }> => {
  const { ticketId } = await intakeIssue({
    db,
    intake: { ...sampleIntake({ number }), agent: HEADLESS_AGENT_NAME },
  });
  const claim = await claimNextRun({
    db,
    workerId,
    agent: fakeAgent({ name: HEADLESS_AGENT_NAME, simulated: false }),
  });

  return { ticketId, runId: claim!.run.id };
};

// The database clock sets the age, as it does for the sweep that reads it.
export const setHeartbeatAge = ({
  db,
  runId,
  age,
}: {
  db: Knex;
  runId: number;
  age: string;
}): Promise<unknown> =>
  db.raw('UPDATE runs SET heartbeat_at = now() - ?::interval WHERE id = ?', [age, runId]);

export const readRunRow = ({ db, runId }: { db: Knex; runId: number }): Promise<Row> =>
  db<Row>(DbTables.Runs).where({ id: runId }).first() as Promise<Row>;
