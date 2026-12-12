import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';

describe('runManager.findManyByTicketId', () => {
  const db = useMigratedDatabase();

  const ticketWithRuns = async ({ number, extraRuns }: { number: number; extraRuns: number }) => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake({ number }) });
    const runIds: number[] = [];

    for (let index = 0; index < extraRuns; index += 1) {
      const [first] = await runManager.findManyByTicketId({ db, ticketId });

      // One active run per ticket: the previous one must be over before the next is queued.
      await runManager.updateOne({ db, runId: first!.id, status: 'failed' });
      runIds.push((await runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME })).id);
    }

    return { ticketId, runIds };
  };

  it('returns every run of the ticket, newest first', async () => {
    const { ticketId, runIds } = await ticketWithRuns({ number: 1, extraRuns: 2 });

    const runs = await runManager.findManyByTicketId({ db, ticketId });

    expect(runs.map(({ id }) => id)).toEqual([...runIds].reverse().concat(1));
    expect(runs[0]).toMatchObject({ ticketId, createdAt: expect.any(Date) as Date });
  });

  it('leaves another ticket’s runs out', async () => {
    const first = await ticketWithRuns({ number: 1, extraRuns: 1 });
    const second = await ticketWithRuns({ number: 2, extraRuns: 0 });

    const runs = await runManager.findManyByTicketId({ db, ticketId: first.ticketId });

    expect(runs.every(({ ticketId }) => ticketId === first.ticketId)).toBe(true);
    expect(runs).toHaveLength(2);
    expect(await runManager.findManyByTicketId({ db, ticketId: second.ticketId })).toHaveLength(1);
  });

  it('returns an empty list for a ticket with no runs', async () => {
    expect(await runManager.findManyByTicketId({ db, ticketId: 9_999 })).toEqual([]);
  });
});
