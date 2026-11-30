import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const CONCURRENT_CLAIMERS = 8;
const QUEUED_RUNS = 20;
const CLAIMER_LOOPS = 5;

type Row = Record<string, unknown>;

describe('claimNextRun', () => {
  const db = useMigratedDatabase();
  const agent = fakeAgent();

  it('claims the queued run, marks the ticket in progress and records run_claimed', async () => {
    const { ticketId } = await intakeIssue({ db, intake: sampleIntake() });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(claim?.run).toMatchObject({
      status: 'running',
      workerId: 'worker-a',
      agent: 'simulated',
      claimedAt: expect.any(Date) as Date,
    });
    expect(claim?.ticket.stage).toBe('in_progress');
    const claimed = await db<Row>(DbTables.Events).where({ type: 'run_claimed' }).first();

    expect(claimed).toMatchObject({
      actor: 'worker-a',
      simulated: false,
      message: 'Claimed by worker-a',
      ticket_id: ticketId,
    });
  });

  it('returns null when nothing is queued, and never re-claims a running run', async () => {
    expect(await claimNextRun({ db, workerId: 'worker-a', agent })).toBeNull();
    await intakeIssue({ db, intake: sampleIntake() });
    await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(await claimNextRun({ db, workerId: 'worker-b', agent })).toBeNull();
  });

  it('lets exactly one of 8 concurrent claimers take a single queued run', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    const claims = await Promise.all(
      Array.from({ length: CONCURRENT_CLAIMERS }, (_, index) =>
        claimNextRun({ db, workerId: `worker-${index}`, agent }),
      ),
    );

    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await countEvents({ db, type: 'run_claimed' })).toBe(1);
  });

  it('claims each of 20 runs exactly once across 5 concurrent claimers', async () => {
    for (let number = 1; number <= QUEUED_RUNS; number += 1) {
      await intakeIssue({ db, intake: sampleIntake({ number }) });
    }
    const claimUntilEmpty = async (workerId: string) => {
      const runIds: number[] = [];

      for (
        let claim = await claimNextRun({ db, workerId, agent });
        claim;
        claim = await claimNextRun({ db, workerId, agent })
      ) {
        runIds.push(claim.run.id);
      }

      return runIds;
    };

    const runIds = (
      await Promise.all(
        Array.from({ length: CLAIMER_LOOPS }, (_, index) => claimUntilEmpty(`worker-${index}`)),
      )
    ).flat();

    expect(runIds).toHaveLength(QUEUED_RUNS);
    expect(new Set(runIds).size).toBe(QUEUED_RUNS);
  });
});
