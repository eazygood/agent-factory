import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as repoManager from '../../src/managers/repo-manager.ts';
import * as ticketManager from '../../src/managers/ticket-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents, countRows, eventTypesOf } from '../support/db-reads.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const CONCURRENT_SUBMISSIONS = 10;

type Row = Record<string, unknown>;
type UpdatedAtRow = { updated_at: Date };

describe('intakeIssue', () => {
  const db = useMigratedDatabase();

  it('creates one ticket, one queued run and two intake events for a new issue', async () => {
    const result = await intakeIssue({ db, intake: sampleIntake() });

    expect(result).toEqual({ ticketId: expect.any(Number) as number, created: true });
    expect(await db<Row>(DbTables.Tickets).first()).toMatchObject({
      stage: 'queued',
      issue_number: 12,
      labels: [],
    });
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({
      status: 'queued',
      worker_id: null,
      agent: null,
    });
    expect(await eventTypesOf({ db, ticketId: result.ticketId })).toEqual([
      'ticket_created',
      'run_queued',
    ]);
    expect(await db<Row>(DbTables.Events).where({ simulated: true }).first()).toBeUndefined();
  });

  it('ignores a sequential duplicate and records it on the timeline', async () => {
    const first = await intakeIssue({ db, intake: sampleIntake() });
    const second = await intakeIssue({ db, intake: sampleIntake() });

    expect(second).toEqual({ ticketId: first.ticketId, created: false });
    expect(await countRows({ db, table: DbTables.Tickets })).toBe(1);
    expect(await countRows({ db, table: DbTables.Runs })).toBe(1);
    expect(await eventTypesOf({ db, ticketId: first.ticketId })).toEqual([
      'ticket_created',
      'run_queued',
      'duplicate_ignored',
    ]);
  });

  it('creates exactly one ticket from 10 concurrent submissions of the same issue', async () => {
    const results = await Promise.all(
      Array.from({ length: CONCURRENT_SUBMISSIONS }, () =>
        intakeIssue({ db, intake: sampleIntake() }),
      ),
    );

    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(results.map((result) => result.ticketId)).size).toBe(1);
    expect(await countRows({ db, table: DbTables.Tickets })).toBe(1);
    expect(await countRows({ db, table: DbTables.Runs })).toBe(1);
    expect(await countEvents({ db, type: 'ticket_created' })).toBe(1);
    expect(await countEvents({ db, type: 'run_queued' })).toBe(1);
    expect(await countEvents({ db, type: 'duplicate_ignored' })).toBe(CONCURRENT_SUBMISSIONS - 1);
  });

  it('creates separate tickets for the same issue number in two repos', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const other = await intakeIssue({
      db,
      intake: sampleIntake({ githubId: 202, name: 'billing-api' }),
    });

    expect(other.created).toBe(true);
    expect(await countRows({ db, table: DbTables.Tickets })).toBe(2);
  });

  it('keeps one repo row when GitHub renames it, and still dedupes the issue', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const renamed = await intakeIssue({
      db,
      intake: sampleIntake({ owner: 'acme', name: 'async-tools' }),
    });

    expect(renamed.created).toBe(false);
    expect(await db(DbTables.Repos).select('owner', 'name')).toEqual([
      { owner: 'acme', name: 'async-tools' },
    ]);
  });

  it('stores an issue whose body is null', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake({ body: null }) });

    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      body: null,
    });
  });

  it('moves the ticket updated_at forward on a duplicate', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    // Backdated so the comparison never ties on the clock's resolution.
    await db(DbTables.Tickets)
      .where({ id: ticketId })
      .update({ updated_at: db.raw("now() - interval '1 hour'") });
    const readUpdatedAt = async () => {
      const ticket = await db(DbTables.Tickets)
        .where({ id: ticketId })
        .first<UpdatedAtRow>('updated_at');

      return ticket.updated_at.getTime();
    };
    const before = await readUpdatedAt();

    await intakeIssue({ db, intake: sampleIntake() });

    expect(await readUpdatedAt()).toBeGreaterThan(before);
  });

  it('round-trips labels containing quotes and braces', async () => {
    const labels = ['bug', 'say "hi"', '{x}'];

    const { ticketId } = await intakeIssue({ db, intake: sampleIntake({ labels }) });

    expect(await db<Row>(DbTables.Tickets).where({ id: ticketId }).first()).toMatchObject({
      labels,
    });
  });

  it('lets the unique constraint refuse a second ticket for the same issue', async () => {
    const { repository, issue } = sampleIntake();
    const repo = await repoManager.upsertOne({ db, repo: repository });
    const ticket = {
      repoId: repo.id,
      issueNumber: issue.number,
      title: issue.title,
      body: issue.body,
      labels: issue.labels,
      stage: 'queued' as const,
    };

    const first = await ticketManager.createOne({ db, ticket });
    const second = await ticketManager.createOne({ db, ticket });

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(await countRows({ db, table: DbTables.Tickets })).toBe(1);
  });

  it('finds a repo by its id, and returns null for an unknown one', async () => {
    const { repository } = sampleIntake();
    const repo = await repoManager.upsertOne({ db, repo: repository });

    expect(await repoManager.findOne({ db, repoId: repo.id })).toEqual(repo);
    expect(await repoManager.findOne({ db, repoId: repo.id + 1 })).toBeNull();
  });
});
