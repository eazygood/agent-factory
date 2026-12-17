import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  HEADLESS_WORKER,
  OTHER_WORKER,
  readRunRow,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';

const FIRST_COMMIT = 'a'.repeat(40);
const SECOND_COMMIT = 'b'.repeat(40);
const OTHER_ISSUE_NUMBER = 99;

describe('recorded pushed commits', () => {
  const db = useMigratedDatabase();

  const owner = async () => {
    const { runId, ticketId } = await startHeadlessRun({ db });

    return { ticketId, lease: { db, runId, workerId: HEADLESS_WORKER } };
  };

  describe('appendPushedCommit', () => {
    it('records commits in order and records one commit once', async () => {
      const { lease } = await owner();

      await runManager.appendPushedCommit({ ...lease, commit: FIRST_COMMIT });
      await runManager.appendPushedCommit({ ...lease, commit: SECOND_COMMIT });
      const run = await runManager.appendPushedCommit({ ...lease, commit: FIRST_COMMIT });

      expect(run?.pushedCommits).toEqual([FIRST_COMMIT, SECOND_COMMIT]);
      expect((await readRunRow({ db, runId: lease.runId })).pushed_commits).toEqual([
        FIRST_COMMIT,
        SECOND_COMMIT,
      ]);
    });

    it('returns null for another workerId and records nothing', async () => {
      const { lease } = await owner();

      const run = await runManager.appendPushedCommit({
        ...lease,
        workerId: OTHER_WORKER,
        commit: FIRST_COMMIT,
      });

      expect(run).toBeNull();
      expect((await readRunRow({ db, runId: lease.runId })).pushed_commits).toEqual([]);
    });

    it('returns null once the run is no longer running', async () => {
      const { lease } = await owner();

      await db(DbTables.Runs).where({ id: lease.runId }).update({ status: 'failed' });

      expect(await runManager.appendPushedCommit({ ...lease, commit: FIRST_COMMIT })).toBeNull();
    });
  });

  describe('findPushedCommitsForTicket', () => {
    it('lists the commits of every run of the ticket and of no other ticket', async () => {
      const { ticketId, lease } = await owner();
      const otherTicket = await startHeadlessRun({
        db,
        number: OTHER_ISSUE_NUMBER,
        workerId: OTHER_WORKER,
      });

      await runManager.appendPushedCommit({ ...lease, commit: FIRST_COMMIT });
      await db(DbTables.Runs).where({ id: lease.runId }).update({ status: 'failed' });
      await runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME });
      await runManager.appendPushedCommit({
        db,
        runId: otherTicket.runId,
        workerId: OTHER_WORKER,
        commit: SECOND_COMMIT,
      });

      expect(await runManager.findPushedCommitsForTicket({ db, ticketId })).toEqual([FIRST_COMMIT]);
      expect(
        await runManager.findPushedCommitsForTicket({ db, ticketId: otherTicket.ticketId }),
      ).toEqual([SECOND_COMMIT]);
    });
  });
});
