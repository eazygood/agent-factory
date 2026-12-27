import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { MAX_AGENT_SESSIONS } from '../../src/entities/run-constants.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import {
  claimConflictRun,
  CONFLICT_FILE,
  divergedRemote,
} from '../support/conflict-run-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { claimConfiguredRun, WORKER } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  AGENT_FILE,
  OWNER_FILE,
  reviewAgent,
  reviewPorts,
  workReview,
  writeInto,
} from '../support/review-run-fixtures.ts';

const RESOLVED = 'both sides\n';

const resolve = ({ workspacePath }: { workspacePath: string }) =>
  writeInto({ dir: workspacePath, path: CONFLICT_FILE, content: RESOLVED });

describe(
  'workClaimedHeadlessRun: publishing a conflict run',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    // A conflict run over a diverged branch, its sessions doing `during`.
    const work = async (during: Parameters<typeof reviewAgent>[0] = { during: resolve }) => {
      const diverged = await divergedRemote({ sandbox });
      const claim = await claimConflictRun({ db });
      const { agent, sessions } = reviewAgent(during);
      const fake = reviewPorts({ sandbox });
      const result = await workReview({ db, claim, fake, agent });

      return { ...diverged, ...result, sessions, fake };
    };

    it("the pushed commit has the branch tip and the default branch head as parents and keeps the owner's file", async () => {
      const { remote, tip, head, run } = await work();

      expect(run?.status).toBe('succeeded');
      expect(remote.parentsOf(remote.tip())).toEqual([tip, head]);
      expect(remote.fileAt(remote.tip(), OWNER_FILE)).toBe(`${OWNER_FILE}\n`);
      expect(remote.fileAt(remote.tip(), CONFLICT_FILE)).toBe(RESOLVED);
    });

    it('leftover markers start another session', async () => {
      let count = 0;
      const { remote, run, sessions } = await work({
        during: async ({ workspacePath }) => {
          count += 1;

          return count === 1
            ? writeInto({ dir: workspacePath, path: AGENT_FILE })
            : resolve({ workspacePath });
        },
      });

      expect(run?.status).toBe('succeeded');
      expect(sessions.map(({ brief }) => brief?.previousFailure)).toEqual([
        null,
        RUN_FAILURES.conflictMarkersLeft,
      ]);
      expect(remote.fileAt(remote.tip(), CONFLICT_FILE)).toBe(RESOLVED);
    });

    it('leftover markers are never pushed', async () => {
      const { remote, tip, run, finished, sessions, fake } = await work({
        during: () => Promise.resolve(),
      });

      expect(run?.status).toBe('failed');
      expect(finished).toEqual([RUN_FAILURES.gaveUp]);
      expect(sessions).toHaveLength(MAX_AGENT_SESSIONS);
      expect(sessions.at(-1)?.brief?.previousFailure).toBe(RUN_FAILURES.conflictMarkersLeft);
      expect(fake.namesOf()).not.toContain('sandbox.runCheck');
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(remote.tip()).toBe(tip);
    });

    it('a branch that moved during the run gets no push', async () => {
      const diverged = await divergedRemote({ sandbox });
      const claim = await claimConflictRun({ db });
      let foreign = '';
      const { agent } = reviewAgent({
        during: async ({ workspacePath }) => {
          foreign = await diverged.remote.commit({ path: 'src/late.txt' });
          await resolve({ workspacePath });
        },
      });
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.conflictBranchMoved]);
      expect(diverged.remote.tip()).toBe(foreign);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
    });

    it('a deleted branch gets no push', async () => {
      const diverged = await divergedRemote({ sandbox });
      const claim = await claimConflictRun({ db });
      const { agent } = reviewAgent({
        during: async ({ workspacePath }) => {
          diverged.remote.deleteBranch();
          await resolve({ workspacePath });
        },
      });
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.conflictBranchMoved]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
    });

    it('a reclaimed run that already pushed succeeds', async () => {
      const { remote } = await divergedRemote({ sandbox });
      const pushed = remote.mergeMain('-X', 'ours');
      const claim = await claimConflictRun({ db });

      await runManager.appendPushedCommit({
        db,
        runId: claim.run.id,
        workerId: WORKER,
        commit: pushed,
      });

      const { agent, sessions } = reviewAgent({ during: () => Promise.resolve() });
      const { run } = await workReview({ db, claim, fake: reviewPorts({ sandbox }), agent });

      expect(run?.status).toBe('succeeded');
      expect(sessions).toHaveLength(1);
      expect(remote.tip()).toBe(pushed);
    });

    it('a fresh run afterwards is refused', async () => {
      const { remote } = await divergedRemote({ sandbox });
      const claim = await claimConfiguredRun({ db });

      await db(DbTables.Runs).insert({
        ticket_id: claim.ticket.id,
        agent: HEADLESS_AGENT_NAME,
        status: 'succeeded',
        resolves_conflicts: true,
        pushed_commits: [remote.tip()],
      });

      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.reviewRoundOnBranch]);
      expect(sessions).toEqual([]);
    });
  },
);
