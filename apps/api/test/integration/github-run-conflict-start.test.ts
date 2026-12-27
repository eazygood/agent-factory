import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  claimConflictRun,
  CONFLICT_FILE,
  divergedRemote,
  OURS_LINE,
  THEIRS_LINE,
} from '../support/conflict-run-fixtures.ts';
import { BASE_BRANCH, REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { claimConfiguredRun } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  OPEN_PULL_REQUEST,
  OWNER_FILE,
  remoteRepo,
  reviewAgent,
  reviewPorts,
  workReview,
  writeInto,
} from '../support/review-run-fixtures.ts';

const PROTECTED_FILE = 'src/guarded.txt';
const PROTECTED_LIST = '.github/factory-protected-paths';

describe(
  'workClaimedHeadlessRun: starting a conflict run',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    // Runs the claim and keeps what the first session found in its checkout.
    const firstSession = async ({ paths }: { paths: string[] }) => {
      const claim = await claimConflictRun({ db });
      const seen: string[] = [];
      const { agent, sessions } = reviewAgent({
        during: async ({ workspacePath }) => {
          if (seen.length > 0) return;

          for (const path of paths) {
            seen.push(await readFile(join(workspacePath, path), 'utf8'));
          }

          await writeInto({ dir: workspacePath, path: CONFLICT_FILE, content: 'resolved\n' });
        },
      });
      const fake = reviewPorts({ sandbox });

      await workReview({ db, claim, fake, agent });

      return { seen, sessions, fake };
    };

    const refusalOf = async (github: Parameters<typeof reviewPorts>[0]['github'] = {}) => {
      const claim = await claimConflictRun({ db });
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({ sandbox, ...(github && { github }) });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(sessions).toHaveLength(0);

      return finished;
    };

    it('the first session sees markers on top of the default branch head', async () => {
      const { head, tip } = await divergedRemote({ sandbox });
      const { seen, sessions, fake } = await firstSession({ paths: [CONFLICT_FILE] });

      expect(seen).toEqual([
        `<<<<<<< ${head}\n${OURS_LINE}\n=======\n${THEIRS_LINE}\n>>>>>>> ${tip}\n`,
      ]);
      expect(sessions[0]?.conversation.mergeConflictPaths).toEqual([CONFLICT_FILE]);
      expect(fake.inputsOf('git.cloneLocal')[0]).toMatchObject({ commit: head });
    });

    it('keeps a commit the owner added to the branch', async () => {
      await divergedRemote({ sandbox });
      const { seen } = await firstSession({ paths: [OWNER_FILE] });

      expect(seen).toEqual([`${OWNER_FILE}\n`]);
    });

    it('a clean merge still runs one session', async () => {
      const remote = remoteRepo({ sandbox });

      await remote.openBranch();
      await remote.commit({ path: 'src/main-only.txt', branch: BASE_BRANCH });
      const { seen, sessions } = await firstSession({ paths: [OWNER_FILE, 'src/main-only.txt'] });

      expect(seen).toHaveLength(2);
      expect(sessions).toHaveLength(1);
      expect(sessions[0]?.conversation.mergeConflictPaths).toEqual([]);
    });

    it.each([
      ['closed', { ...OPEN_PULL_REQUEST, state: 'closed' as const }],
      ['missing', null],
    ])('fails when the pull request is %s', async (_name, pullRequest) => {
      await divergedRemote({ sandbox });

      expect(
        await refusalOf({ findPullRequestByBranch: () => Promise.resolve(pullRequest) }),
      ).toEqual([RUN_FAILURES.reviewPullRequestClosed]);
    });

    it('fails when the branch is gone', async () => {
      const { remote } = await divergedRemote({ sandbox });

      remote.deleteBranch();

      expect(await refusalOf()).toEqual([RUN_FAILURES.reviewPullRequestClosed]);
    });

    it('fails on a binary conflict before any session', async () => {
      await divergedRemote({
        sandbox,
        path: 'src/image.bin',
        theirs: Buffer.from([0, 1]),
        ours: Buffer.from([0, 2]),
      });

      expect(await refusalOf()).toEqual([RUN_FAILURES.conflictNotShowable]);
    });

    it('fails when the pull request changes a protected file', async () => {
      const remote = remoteRepo({ sandbox });

      await remote.openBranch();
      await remote.commit({
        path: PROTECTED_LIST,
        content: `${PROTECTED_FILE}\n`,
        branch: BASE_BRANCH,
      });
      await remote.commit({ path: PROTECTED_FILE });

      expect(await refusalOf()).toEqual([RUN_FAILURES.reviewProtectedPath]);
    });

    it('a ticket run without the flag is unchanged', async () => {
      const claim = await claimConfiguredRun({ db });
      const { agent, sessions } = reviewAgent();
      const fake = reviewPorts({
        sandbox,
        github: { findPullRequestByBranch: () => Promise.resolve(null) },
      });
      const { run } = await workReview({ db, claim, fake, agent });

      expect(run?.status).toBe('succeeded');
      expect(sessions[0]?.conversation.mergeConflictPaths).toBeNull();
      expect(fake.namesOf()).not.toContain('git.mergeCommits');
    });
  },
);
