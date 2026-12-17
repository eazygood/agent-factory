import type { TicketStage } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { ticketManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

describe('ticket merge conflicts', () => {
  const db = useMigratedDatabase();

  const seedTicket = async ({
    stage,
    number = 12,
  }: {
    stage: TicketStage;
    number?: number;
  }): Promise<number> => {
    await intakeIssue({ db, intake: sampleIntake({ number }) });

    const ticket = await ticketManager.findOneByIssue({ db, repoId: 1, issueNumber: number });

    await db(DbTables.Tickets).where({ id: ticket!.id }).update({ stage });

    return ticket!.id;
  };

  const hasConflicts = async ({ ticketId }: { ticketId: number }) =>
    (await ticketManager.findOne({ db, ticketId }))!.hasMergeConflicts;

  describe('updateOneMergeConflicts', () => {
    it('flags a ticket in review and says it changed', async () => {
      const ticketId = await seedTicket({ stage: 'review' });

      await expect(
        ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true }),
      ).resolves.toBe(true);
      expect(await hasConflicts({ ticketId })).toBe(true);
    });

    it('says nothing changed when the ticket already has that value', async () => {
      const ticketId = await seedTicket({ stage: 'review' });

      await ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true });

      await expect(
        ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true }),
      ).resolves.toBe(false);
      await expect(
        ticketManager.updateOneMergeConflicts({
          db,
          ticketId: await seedTicket({ stage: 'review', number: 13 }),
          hasMergeConflicts: false,
        }),
      ).resolves.toBe(false);
    });

    it('clears the flag and says it changed', async () => {
      const ticketId = await seedTicket({ stage: 'review' });

      await ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true });

      await expect(
        ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: false }),
      ).resolves.toBe(true);
      expect(await hasConflicts({ ticketId })).toBe(false);
    });

    it.each<TicketStage>(['queued', 'in_progress', 'done', 'failed'])(
      'leaves a ticket in %s alone, because only a pull request waiting in review can conflict',
      async (stage) => {
        const ticketId = await seedTicket({ stage });

        await expect(
          ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true }),
        ).resolves.toBe(false);
        expect(await hasConflicts({ ticketId })).toBe(false);
      },
    );

    it('lets exactly one of two racing callers see the change', async () => {
      const ticketId = await seedTicket({ stage: 'review' });

      const results = await Promise.all([
        ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true }),
        ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true }),
      ]);

      expect(results.toSorted()).toEqual([false, true]);
    });
  });

  describe('updateOne', () => {
    const flaggedReviewTicket = async (): Promise<number> => {
      const ticketId = await seedTicket({ stage: 'review' });

      await ticketManager.updateOneMergeConflicts({ db, ticketId, hasMergeConflicts: true });

      return ticketId;
    };

    it.each<TicketStage>(['queued', 'in_progress', 'review', 'done', 'failed'])(
      'clears the flag when the ticket moves to %s, because the old pull request state is gone',
      async (stage) => {
        const ticketId = await flaggedReviewTicket();

        await ticketManager.updateOne({ db, ticketId, stage });

        expect(await hasConflicts({ ticketId })).toBe(false);
      },
    );

    it('clears the flag when a guarded move finds the ticket in the stage it expects', async () => {
      const ticketId = await flaggedReviewTicket();

      await ticketManager.updateOne({ db, ticketId, stage: 'done', onlyFromStage: 'review' });

      expect(await hasConflicts({ ticketId })).toBe(false);
    });

    it('keeps the flag when a guarded move finds another stage and so does not move', async () => {
      const ticketId = await flaggedReviewTicket();

      await ticketManager.updateOne({
        db,
        ticketId,
        stage: 'in_progress',
        onlyFromStage: 'queued',
      });

      expect(await hasConflicts({ ticketId })).toBe(true);
    });

    it('keeps the flag when only the ticket is bumped for a new event', async () => {
      const ticketId = await flaggedReviewTicket();

      await ticketManager.updateOne({ db, ticketId });

      expect(await hasConflicts({ ticketId })).toBe(true);
    });
  });

  describe('findManyByStage', () => {
    it('lists only the tickets in that stage', async () => {
      const inReview = await seedTicket({ stage: 'review', number: 20 });

      await seedTicket({ stage: 'failed', number: 21 });
      await seedTicket({ stage: 'queued', number: 22 });

      const tickets = await ticketManager.findManyByStage({ db, stage: 'review' });

      expect(tickets.map(({ id }) => id)).toEqual([inReview]);
    });
  });
});
