import { MAX_AGENT_SESSIONS } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

type Row = Record<string, unknown>;

const FIRST_ISSUE = 1;
const SECOND_ISSUE = 2;

describe('claimNextRun and the session cap', () => {
  const db = useMigratedDatabase();
  const agent = fakeAgent();

  it('never claims a run that has used all its sessions', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await db(DbTables.Runs).update({ sessions_started: MAX_AGENT_SESSIONS });

    expect(await claimNextRun({ db, workerId: 'worker-a', agent })).toBeNull();
    expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'queued' });
  });

  it('claims a run with one session left and counts the last one', async () => {
    await intakeIssue({ db, intake: sampleIntake() });
    await db(DbTables.Runs).update({ sessions_started: MAX_AGENT_SESSIONS - 1 });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(claim?.run).toMatchObject({ sessionsStarted: MAX_AGENT_SESSIONS });
  });

  it('claims the run behind one that used all its sessions, and leaves that one queued', async () => {
    await intakeIssue({ db, intake: sampleIntake({ number: FIRST_ISSUE }) });
    await intakeIssue({ db, intake: sampleIntake({ number: SECOND_ISSUE }) });
    const capped = await db<Row>(DbTables.Runs).orderBy('id').first();

    await db(DbTables.Runs)
      .where({ id: capped?.id })
      .update({ sessions_started: MAX_AGENT_SESSIONS });

    const claim = await claimNextRun({ db, workerId: 'worker-a', agent });

    expect(claim?.run.id).not.toBe(capped?.id);
    expect(claim?.ticket.issueNumber).toBe(SECOND_ISSUE);
    expect(await db<Row>(DbTables.Runs).where({ id: capped?.id }).first()).toMatchObject({
      status: 'queued',
      sessions_started: MAX_AGENT_SESSIONS,
    });
  });
});
