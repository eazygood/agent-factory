import { describe, expect, it, vi } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const SECRET_ERROR = 'sk-ant-leaky-distinctive-error-text';

describe('workClaimedHeadlessRun: prepare', () => {
  const db = useMigratedDatabase();

  it('fails before any spend when the repo has no checks', async () => {
    const claim = await claimConfiguredRun({ db, checks: [] });
    const fake = fakeRunPorts();
    const workTicket = vi.fn<CodingAgent['workTicket']>();

    const run = await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.noChecks]);
    expect(fake.calls).toEqual([]);
    expect(workTicket).not.toHaveBeenCalled();
    expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
  });

  it('fails with the clone message when the clone throws, and names the cause only in the log', async () => {
    const claim = await claimConfiguredRun({ db });
    const workTicket = vi.fn<CodingAgent['workTicket']>();
    const fake = fakeRunPorts({
      git: { cloneBranch: () => Promise.reject(new Error(SECRET_ERROR)) },
    });

    const run = await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.cloneFailed]);
    expect(JSON.stringify(events)).not.toContain(SECRET_ERROR);
    expect(fake.lines.join('\n')).toContain(SECRET_ERROR);
    expect(workTicket).not.toHaveBeenCalled();
    expect(fake.namesOf()).not.toContain('workspace.remove');
    expect(fake.logState.closed).toBe(true);
  });

  it('fails with the clone message when the workspace cannot be prepared', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({ workspace: { prepare: () => Promise.reject(new Error('disk')) } });

    await runHeadless({ db, claim, fake });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.cloneFailed]);
    expect(fake.namesOf()).not.toContain('git.cloneBranch');
  });

  it('fails with the clone message when the repo has no installation', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();

    await db(DbTables.Repos).update({ installation_id: null });
    await runHeadless({ db, claim, fake });

    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.cloneFailed]);
    expect(fake.namesOf()).not.toContain('git.cloneBranch');
  });

  it('records the session checkout as the workspace and the issue branch on the run', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const runId = claim.run.id;

    await runHeadless({ db, claim, fake });

    expect(fake.inputsOf('github.mintInstallationToken')[0]).toMatchObject({
      installationId: 8001,
      repo: 'factory-owner/gamma',
    });
    expect(fake.inputsOf('github.fetchDefaultBranch')).toHaveLength(1);
    expect(await readRunRow({ db, runId })).toMatchObject({
      branch: 'factory/issue-12',
      workspace_path: `/work/run-${runId}/claim-1/session`,
      log_path: `/work/run-${runId}/run.log`,
    });
  });

  it('uses the stored default branch without asking GitHub', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();

    await db(DbTables.Repos).update({ default_branch: 'trunk' });
    await runHeadless({ db, claim, fake });

    expect(fake.inputsOf('github.fetchDefaultBranch')).toEqual([]);
    expect(fake.inputsOf('git.cloneBranch')[0]).toMatchObject({ branch: 'trunk' });
  });
});
