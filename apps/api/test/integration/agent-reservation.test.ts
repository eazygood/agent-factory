import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const RESERVED_AGENT = 'claude-code';

type Row = Record<string, unknown>;

describe('run reservation', () => {
  const db = useMigratedDatabase();

  it('stores the intake agent on the queued run', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({
      status: 'queued',
      agent: RESERVED_AGENT,
    });
  });

  it('leaves the agent empty when intake names none', async () => {
    await intakeIssue({ db, intake: sampleIntake() });

    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued', agent: null });
  });

  it('keeps the simulated worker from claiming a run reserved for another agent', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect(claim).toBeNull();
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
    expect(await countEvents({ db, type: 'run_claimed' })).toBe(0);
  });

  it('lets an agent claim a run reserved for its own name', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake(), agent: RESERVED_AGENT } });

    const claim = await claimNextRun({
      db,
      workerId: 'worker-a',
      agent: fakeAgent({ name: RESERVED_AGENT, simulated: false }),
    });

    expect(claim?.run).toMatchObject({ status: 'running', agent: RESERVED_AGENT });
  });

  it('skips an older reserved run and claims the next unreserved one', async () => {
    await intakeIssue({ db, intake: { ...sampleIntake({ number: 1 }), agent: RESERVED_AGENT } });
    await intakeIssue({ db, intake: sampleIntake({ number: 2 }) });
    const [, unreservedRunId] = (
      await db<{ id: number }>(DbTables.Runs).orderBy('id').select('id')
    ).map((row) => row.id);

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent: fakeAgent() });

    expect(claim?.run.id).toBe(unreservedRunId);
  });
});
