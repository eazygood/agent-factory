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
const SECOND_CLAIM = 2;
const DEFAULT_BRANCH_TIP = 'b'.repeat(40);
const FETCHED = { title: 'Cap the map limit', body: 'It should stop at ten.' };

describe('workClaimedHeadlessRun: preparing a claim', () => {
  const db = useMigratedDatabase();

  const readTicketText = ({ ticketId }: { ticketId: number }) =>
    db(DbTables.Tickets)
      .where({ id: ticketId })
      .first<{ title: string; body: string }>('title', 'body');

  it('prepares the workspace for the claim number the run is on', async () => {
    const claimed = await claimConfiguredRun({ db });
    const claim = { ...claimed, run: { ...claimed.run, claimCount: SECOND_CLAIM } };
    const fake = fakeRunPorts();

    await runHeadless({ db, claim, fake });

    expect(fake.inputsOf('workspace.prepare')).toEqual([
      { runId: claim.run.id, claimNumber: SECOND_CLAIM },
    ]);
    expect(fake.inputsOf('git.cloneBranch')[0]).toMatchObject({
      dir: `/work/run-${claim.run.id}/claim-${SECOND_CLAIM}/base`,
    });
  });

  describe('the issue as GitHub has it now', () => {
    it('fetches the issue once, after the token is minted and before anything is cloned', async () => {
      const claim = await claimConfiguredRun({ db });
      const fake = fakeRunPorts();

      await runHeadless({ db, claim, fake });

      const names = fake.namesOf();

      expect(fake.inputsOf('github.fetchIssue')).toMatchObject([
        { token: 'ghs_minted_token_1', repo: 'factory-owner/gamma', number: 12 },
      ]);
      expect(names.indexOf('github.mintInstallationToken')).toBeLessThan(
        names.indexOf('github.fetchIssue'),
      );
      expect(names.indexOf('github.fetchIssue')).toBeLessThan(names.indexOf('git.cloneBranch'));
    });

    it('stores the fetched title and body and hands them to the agent', async () => {
      const claim = await claimConfiguredRun({ db });
      const fake = fakeRunPorts();
      const workTicket = vi.fn<CodingAgent['workTicket']>(() =>
        Promise.resolve({ status: 'failed', message: RUN_FAILURES.agentError }),
      );

      expect(claim.ticket.title).not.toBe(FETCHED.title);
      await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });

      expect(await readTicketText({ ticketId: claim.ticket.id })).toEqual(FETCHED);
      expect(workTicket.mock.calls[0]?.[0].ticket).toMatchObject({
        id: claim.ticket.id,
        ...FETCHED,
      });
    });

    it('leaves alone labels a webhook stored while the issue was being fetched', async () => {
      const claim = await claimConfiguredRun({ db });
      const relabelled = ['factory', 'urgent'];
      const fake = fakeRunPorts({
        github: {
          fetchIssue: async () => {
            await db(DbTables.Tickets)
              .where({ id: claim.ticket.id })
              .update({ labels: relabelled });

            return { ...FETCHED, state: 'open' };
          },
        },
      });

      expect(claim.ticket.labels).not.toEqual(relabelled);
      await runHeadless({ db, claim, fake });

      const row = await db(DbTables.Tickets)
        .where({ id: claim.ticket.id })
        .first<{ labels: string[] }>('labels');

      expect(row.labels).toEqual(relabelled);
    });

    it('fails a closed issue before any agent call or model session', async () => {
      const claim = await claimConfiguredRun({ db });
      const workTicket = vi.fn<CodingAgent['workTicket']>();
      const fake = fakeRunPorts({
        github: { fetchIssue: () => Promise.resolve({ ...FETCHED, state: 'closed' }) },
      });

      const run = await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });
      const events = await readEvents({ db, ticketId: claim.ticket.id });

      expect(run?.status).toBe('failed');
      expect(finishedMessages({ events })).toEqual([RUN_FAILURES.issueClosed]);
      expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
      expect(workTicket).not.toHaveBeenCalled();
      expect(fake.namesOf()).not.toContain('modelAccess.open');
      expect(fake.namesOf()).not.toContain('git.cloneBranch');
      expect(fake.logState.closed).toBe(true);
    });

    it('fails with the clone message when the issue cannot be fetched, naming the cause only in the log', async () => {
      const claim = await claimConfiguredRun({ db });
      const workTicket = vi.fn<CodingAgent['workTicket']>();
      const fake = fakeRunPorts({
        github: { fetchIssue: () => Promise.reject(new Error(SECRET_ERROR)) },
      });

      const run = await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });
      const events = await readEvents({ db, ticketId: claim.ticket.id });

      expect(run?.status).toBe('failed');
      expect(finishedMessages({ events })).toEqual([RUN_FAILURES.cloneFailed]);
      expect(JSON.stringify(events)).not.toContain(SECRET_ERROR);
      expect(fake.lines.join('\n')).toContain(SECRET_ERROR);
      expect(workTicket).not.toHaveBeenCalled();
      expect(fake.namesOf()).not.toContain('modelAccess.open');
      expect(fake.namesOf()).not.toContain('git.cloneBranch');
    });
  });

  describe('the base clone and the branch', () => {
    const baseClonePath = ({ runId }: { runId: number }) => `/work/run-${runId}/claim-1/base`;

    const runOnTip = async () => {
      const claim = await claimConfiguredRun({ db });
      const fake = fakeRunPorts({ git: { headCommit: () => Promise.resolve(DEFAULT_BRANCH_TIP) } });

      await runHeadless({ db, claim, fake });

      return { claim, fake, runId: claim.run.id };
    };

    it('clones the default branch into the host-only base clone, not the session checkout', async () => {
      const { fake, runId } = await runOnTip();

      expect(fake.inputsOf('git.cloneBranch')[0]).toMatchObject({
        url: 'https://github.com/factory-owner/gamma.git',
        branch: 'main',
        dir: baseClonePath({ runId }),
        token: 'ghs_minted_token_1',
      });
      expect(fake.inputsOf('git.cloneBranch')[0]).not.toMatchObject({
        dir: `/work/run-${runId}/claim-1/session`,
      });
    });

    it('takes the base commit from the base clone and cuts both checkouts from it', async () => {
      const { fake, runId } = await runOnTip();
      const fromBase = { sourceDir: baseClonePath({ runId }), commit: DEFAULT_BRANCH_TIP };

      expect(fake.inputsOf('git.headCommit')[0]).toMatchObject({ dir: baseClonePath({ runId }) });
      expect(fake.inputsOf('git.cloneLocal')).toMatchObject([
        { ...fromBase, dir: `/work/run-${runId}/claim-1/session` },
        { ...fromBase, dir: `/work/run-${runId}/claim-1/checks` },
      ]);
      expect(fake.inputsOf('sandbox.exportPatch')).toMatchObject([
        { baseCommit: DEFAULT_BRANCH_TIP },
      ]);
    });

    it('names the branch after the issue alone and records it', async () => {
      const { fake, runId } = await runOnTip();

      expect(fake.inputsOf('git.createBranch')).toMatchObject([
        { dir: `/work/run-${runId}/claim-1/publish`, branch: 'factory/issue-12' },
      ]);
      expect((await readRunRow({ db, runId })).branch).toBe('factory/issue-12');
    });
  });
});
