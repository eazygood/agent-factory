import type { EventType } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import type { TelegramDraft } from '../../src/entities/telegram-draft.ts';
import { repoManager, ticketManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';

export const MILLISECONDS_PER_DAY = 86_400_000;

export const daysAgo = ({ days }: { days: number }): Date =>
  new Date(Date.now() - days * MILLISECONDS_PER_DAY);

export const insertRepoId = async ({ db }: { db: Knex }): Promise<number> => {
  const repo = await repoManager.upsertOne({
    db,
    repo: { githubId: 101, owner: 'demo', name: 'async-utils' },
  });

  return repo.id;
};

export const insertTicketId = async ({ db }: { db: Knex }): Promise<number> => {
  const repoId = await insertRepoId({ db });
  const ticket = await ticketManager.createOne({
    db,
    ticket: { repoId, issueNumber: 1, title: 'A ticket', body: null, labels: [], stage: 'queued' },
  });

  return ticket!.id;
};

type DraftRowOverrides = Partial<Pick<TelegramDraft, 'status' | 'createdAt'>>;

export const insertDraftRow = async ({
  db,
  repoId,
  status = 'pending',
  createdAt = new Date(),
}: { db: Knex; repoId: number } & DraftRowOverrides): Promise<number> => {
  const [row] = await db(DbTables.TelegramDrafts)
    .insert({ repo_id: repoId, title: 'A draft', body: 'Its body', status, created_at: createdAt })
    .returning<{ id: number }[]>('id');

  return row!.id;
};

// Explicit created_at, so a test places an event inside or outside the settle window without
// sleeping. Without it the column default (clock_timestamp()) stamps the insert.
export const insertEventRow = async ({
  db,
  ticketId,
  type = 'run_finished',
  createdAt,
}: {
  db: Knex;
  ticketId: number;
  type?: EventType;
  createdAt?: Date;
}): Promise<number> => {
  const [row] = await db(DbTables.Events)
    .insert({
      ticket_id: ticketId,
      actor: 'worker',
      type,
      message: 'm',
      simulated: false,
      ...(createdAt && { created_at: createdAt }),
    })
    .returning<{ id: number | string }[]>('id');

  return Number(row!.id);
};
