import { MAX_AGENT_SESSIONS } from '@agent-factory/contracts';
import type { RunStatus, TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from './intake-fixtures.ts';
import { CONFIG_REPO, seedConfigRepo } from './repo-config-fixtures.ts';

const RETRY_ISSUE_NUMBER = 12;

type Row = Record<string, unknown>;

// By default a ticket as the agent leaves it after giving up: failed, its one run failed with
// every session used. Each option moves one fact so a test can break exactly one condition.
export const seedRetryableTicket = async ({
  db,
  stage = 'failed',
  runStatus = 'failed',
  agent = HEADLESS_AGENT_NAME,
  sessionsStarted = MAX_AGENT_SESSIONS,
}: {
  db: Knex;
  stage?: TicketStage;
  runStatus?: RunStatus;
  agent?: string;
  sessionsStarted?: number;
}): Promise<{ ticketId: number; repoId: number }> => {
  const repo = await seedConfigRepo({ db });
  const { ticketId } = await intakeIssue({
    db,
    intake: { ...sampleIntake({ ...CONFIG_REPO, number: RETRY_ISSUE_NUMBER }), agent },
  });

  await db(DbTables.Tickets).where({ id: ticketId }).update({ stage });
  await db(DbTables.Runs)
    .where({ ticket_id: ticketId })
    .update({ status: runStatus, sessions_started: sessionsStarted });

  return { ticketId, repoId: repo.id };
};

export const readRunRows = ({ db }: { db: Knex }): Promise<Row[]> =>
  db<Row>(DbTables.Runs).orderBy('id');

export const readLastEvent = ({ db }: { db: Knex }): Promise<Row | undefined> =>
  db<Row>(DbTables.Events).orderBy('id', 'desc').first();

export const readTicketStage = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<unknown> =>
  (await db<Row>(DbTables.Tickets).where({ id: ticketId }).first('stage'))?.stage;
