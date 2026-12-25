import { beforeEach, describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as networkRequestManager from '../../src/managers/network-request-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const MIGRATIONS = ['20261222000003_host_event_types.ts', '20261222000002_network_requests.ts'];
const DECIDER = 'telegram';

describe('network requests', () => {
  const db = useMigratedDatabase();
  let ticketId = 0;
  let runId = 0;

  beforeEach(async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    const run = await db(DbTables.Runs).first<{ id: number; ticket_id: number }>('id', 'ticket_id');

    runId = Number(run.id);
    ticketId = Number(run.ticket_id);
  });

  const refuse = (host: string) =>
    networkRequestManager.recordRefusal({ db, runId, ticketId, host });

  it('records a refused host once, as pending', async () => {
    await expect(refuse('a.example.com')).resolves.toMatchObject({
      runId,
      ticketId,
      host: 'a.example.com',
      status: 'pending',
      decidedBy: null,
    });
    await expect(refuse('a.example.com')).resolves.toBeNull();
  });

  it('records no fourth host for a run', async () => {
    for (const host of ['a.example.com', 'b.example.com', 'c.example.com']) {
      await expect(refuse(host)).resolves.not.toBeNull();
    }

    await expect(refuse('d.example.com')).resolves.toBeNull();
  });

  it('holds the cap when refusals arrive together', async () => {
    const results = await Promise.all(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((label) => refuse(`${label}.example.com`)),
    );

    expect(results.filter((result) => result !== null)).toHaveLength(3);
  });

  it('decides a request once and never flips it', async () => {
    const { id } = (await refuse('a.example.com'))!;
    const decide = (status: 'allowed' | 'denied') =>
      networkRequestManager.decideOne({ db, id, status, decidedBy: DECIDER });

    await expect(decide('allowed')).resolves.toMatchObject({
      status: 'allowed',
      decidedBy: DECIDER,
      decidedAt: expect.any(Date) as Date,
    });
    await expect(decide('allowed')).resolves.toBeNull();
    await expect(decide('denied')).resolves.toBeNull();
    await expect(networkRequestManager.findOne({ db, id })).resolves.toMatchObject({
      status: 'allowed',
    });
  });

  it('lists only the hosts allowed for the ticket', async () => {
    const allowed = (await refuse('a.example.com'))!;
    const denied = (await refuse('b.example.com'))!;

    await refuse('c.example.com');
    await networkRequestManager.decideOne({
      db,
      id: allowed.id,
      status: 'allowed',
      decidedBy: DECIDER,
    });
    await networkRequestManager.decideOne({
      db,
      id: denied.id,
      status: 'denied',
      decidedBy: DECIDER,
    });

    await expect(networkRequestManager.findAllowedHostsByTicket({ db, ticketId })).resolves.toEqual(
      ['a.example.com'],
    );
  });

  it('steps down and up again', async () => {
    try {
      for (const name of MIGRATIONS) await db.migrate.down({ name });

      expect(await db.schema.hasTable('network_requests')).toBe(false);
    } finally {
      await db.migrate.latest();
    }

    expect(await db.schema.hasTable('network_requests')).toBe(true);
  });
});
