import { describe, expect, it } from 'vitest';

import * as runManager from '../../src/managers/run-manager.ts';
import {
  HEADLESS_WORKER,
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const PULL_REQUEST = { number: 42, url: 'https://github.com/demo/async-utils/pull/42' };
const WORKSPACE = {
  workspacePath: '/var/factory/runs/7/claim-1/session',
  logPath: '/var/factory/runs/7/run.log',
};

describe('fenced run writes', () => {
  const db = useMigratedDatabase();

  const owner = async () => {
    const { runId } = await startHeadlessRun({ db });

    return { db, runId, workerId: HEADLESS_WORKER };
  };

  describe('renewLease', () => {
    it('moves heartbeatAt forward for the owner of the running run', async () => {
      const lease = await owner();

      await setHeartbeatAge({ db, runId: lease.runId, age: '1 minute' });
      const before = (await readRunRow({ db, runId: lease.runId })).heartbeat_at as Date;

      const run = await runManager.renewLease(lease);

      expect(run?.heartbeatAt?.getTime()).toBeGreaterThan(before.getTime());
      expect((await readRunRow({ db, runId: lease.runId })).heartbeat_at).toEqual(run?.heartbeatAt);
    });

    it('returns null for another workerId and leaves the heartbeat alone', async () => {
      const lease = await owner();
      const before = await readRunRow({ db, runId: lease.runId });

      expect(await runManager.renewLease({ ...lease, workerId: OTHER_WORKER })).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toEqual(before);
    });

    it.each(['failed', 'succeeded'] as const)('returns null for a %s run', async (status) => {
      const lease = await owner();

      await runManager.updateOne({ db, runId: lease.runId, status });

      expect(await runManager.renewLease(lease)).toBeNull();
    });

    it('lets a database error bubble instead of reading it as a lost lease', async () => {
      const lease = await owner();
      const finished = await db.transaction();

      await finished.rollback();

      await expect(runManager.renewLease({ ...lease, db: finished })).rejects.toThrow();
    });
  });

  describe('finishFenced', () => {
    it('finishes the run once: the second call is null and finished_at is not rewritten', async () => {
      const lease = await owner();

      const first = await runManager.finishFenced({ ...lease, status: 'succeeded' });
      const written = (await readRunRow({ db, runId: lease.runId })).finished_at;
      const second = await runManager.finishFenced({ ...lease, status: 'failed' });

      expect(first).toMatchObject({ status: 'succeeded', finishedAt: expect.any(Date) as Date });
      expect(second).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
        status: 'succeeded',
        finished_at: written,
      });
    });

    it('returns null for another workerId and leaves the run running', async () => {
      const lease = await owner();

      const run = await runManager.finishFenced({
        ...lease,
        workerId: OTHER_WORKER,
        status: 'failed',
      });

      expect(run).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
        status: 'running',
        finished_at: null,
      });
    });
  });

  describe('recordWorkspace, recordBranch and recordPullRequest', () => {
    it('return the updated run for the owner', async () => {
      const lease = await owner();

      expect(await runManager.recordWorkspace({ ...lease, ...WORKSPACE })).toMatchObject(WORKSPACE);
      expect(
        await runManager.recordBranch({ ...lease, branch: 'factory/12-keep-order' }),
      ).toMatchObject({ ...WORKSPACE, branch: 'factory/12-keep-order' });
      expect(await runManager.recordPullRequest({ ...lease, ...PULL_REQUEST })).toMatchObject({
        branch: 'factory/12-keep-order',
        pullRequestNumber: PULL_REQUEST.number,
        pullRequestUrl: PULL_REQUEST.url,
      });
      expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
        workspace_path: WORKSPACE.workspacePath,
        log_path: WORKSPACE.logPath,
        branch: 'factory/12-keep-order',
        pull_request_number: PULL_REQUEST.number,
        pull_request_url: PULL_REQUEST.url,
      });
    });

    it('return null for a stranger and write nothing', async () => {
      const lease = await owner();
      const stranger = { ...lease, workerId: OTHER_WORKER };

      expect(await runManager.recordWorkspace({ ...stranger, ...WORKSPACE })).toBeNull();
      expect(await runManager.recordBranch({ ...stranger, branch: 'factory/12' })).toBeNull();
      expect(await runManager.recordPullRequest({ ...stranger, ...PULL_REQUEST })).toBeNull();
      expect(await readRunRow({ db, runId: lease.runId })).toMatchObject({
        workspace_path: null,
        log_path: null,
        branch: null,
        pull_request_number: null,
        pull_request_url: null,
      });
    });
  });
});
