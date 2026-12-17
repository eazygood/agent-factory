import type { TicketStage } from '@agent-factory/contracts';
import type { Knex } from 'knex';
import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { endRun } from '../../src/managers/github/run-pipeline/records.ts';
import { succeedRun } from '../../src/managers/github/run-pipeline/records-success.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts, PULL_REQUEST } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, readEvents, readStage } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { publishContext } from '../support/publish-branch-fixtures.ts';

const WEBHOOK_STAGES: TicketStage[] = ['done', 'failed'];

const readUpdatedAt = async ({ db, ticketId }: { db: Knex; ticketId: number }) =>
  (await db(DbTables.Tickets).where({ id: ticketId }).first<{ updated_at: Date }>('updated_at'))
    .updated_at;

// A run moves its ticket only out of in_progress, the stage its claim set. Any other stage was set
// by a pull request webhook while the run was in flight, and stands; the run and its events are
// still written, and the ticket is still bumped.
describe('the end of a run moves its ticket only from in_progress', () => {
  const db = useMigratedDatabase();

  const claimWithStage = async ({ stage }: { stage: TicketStage | null }) => {
    const claim = await claimConfiguredRun({ db });

    if (stage !== null) {
      await db(DbTables.Tickets).where({ id: claim.ticket.id }).update({ stage });
    }

    const ctx = await publishContext({ db, claim, fake: fakeRunPorts() });
    const bumpedBefore = await readUpdatedAt({ db, ticketId: claim.ticket.id });

    return { claim, ctx, bumpedBefore };
  };

  it('fails an in_progress ticket', async () => {
    const { claim, ctx } = await claimWithStage({ stage: null });

    await endRun({ ctx, message: RUN_FAILURES.publishFailed });

    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
  });

  // A failed ticket would stay failed either way, so only a done one tells the fence apart.
  it('leaves a done ticket alone when the run fails', async () => {
    const stage = 'done';
    const { claim, ctx, bumpedBefore } = await claimWithStage({ stage });
    const ended = await endRun({ ctx, message: RUN_FAILURES.publishFailed });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(ended.run?.status).toBe('failed');
    expect(events.at(-1)).toMatchObject({
      type: 'run_finished',
      message: RUN_FAILURES.publishFailed,
    });
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe(stage);
    expect(await readUpdatedAt({ db, ticketId: claim.ticket.id })).not.toEqual(bumpedBefore);
  });

  it('moves an in_progress ticket to review when the run succeeds', async () => {
    const { claim, ctx } = await claimWithStage({ stage: null });

    await succeedRun({ ctx, pullRequest: { ...PULL_REQUEST, change: 'opened' } });

    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('review');
  });

  it.each(WEBHOOK_STAGES)('leaves a %s ticket alone when the run succeeds', async (stage) => {
    const { claim, ctx, bumpedBefore } = await claimWithStage({ stage });
    const run = await succeedRun({ ctx, pullRequest: { ...PULL_REQUEST, change: 'opened' } });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('succeeded');
    expect(events.slice(-2).map(({ type }) => type)).toEqual([
      'pull_request_opened',
      'run_finished',
    ]);
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe(stage);
    expect(await readUpdatedAt({ db, ticketId: claim.ticket.id })).not.toEqual(bumpedBefore);
  });
});
