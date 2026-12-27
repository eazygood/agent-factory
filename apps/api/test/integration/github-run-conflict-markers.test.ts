import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import {
  claimConflictRun,
  CONFLICT_FILE,
  divergedRemote,
  OURS_LINE,
  THEIRS_LINE,
} from '../support/conflict-run-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { reviewAgent, reviewPorts, workReview, writeInto } from '../support/review-run-fixtures.ts';

const writes =
  (content: string) =>
  ({ workspacePath }: { workspacePath: string }) =>
    writeInto({ dir: workspacePath, path: CONFLICT_FILE, content });

describe(
  'workClaimedHeadlessRun: leftover markers and lost pushes',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    const expectRefused = async ({
      during,
      attributes,
    }: {
      during?: (session: { workspacePath: string }) => Promise<unknown>;
      attributes?: string;
    }) => {
      const { remote, tip } = await divergedRemote({ sandbox });
      const branchTip = attributes
        ? await remote.commit({ path: '.gitattributes', content: attributes })
        : tip;
      const claim = await claimConflictRun({ db });
      const { agent, sessions } = reviewAgent({ during: during ?? (() => Promise.resolve()) });
      const fake = reviewPorts({ sandbox });
      const { finished } = await workReview({ db, claim, fake, agent });

      expect(finished).toEqual([RUN_FAILURES.gaveUp]);
      expect(sessions.at(-1)?.brief?.previousFailure).toBe(RUN_FAILURES.conflictMarkersLeft);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(remote.tip()).toBe(branchTip);
    };

    it('finds markers in a file that .gitattributes exports as binary', async () => {
      await expectRefused({ attributes: '*.md -diff\n' });
    });

    it('refuses a separator left behind when the labelled markers are gone', async () => {
      await expectRefused({ during: writes(`${OURS_LINE}\n=======\n${THEIRS_LINE}\n`) });
    });

    it('trusts its own commit when the push landed but the answer was lost', async () => {
      const { remote, tip, head } = await divergedRemote({ sandbox });
      const claim = await claimConflictRun({ db });
      const real = createGitAdapter();
      let lost = false;
      const fake = reviewPorts({
        sandbox,
        gitPort: {
          pushCommit: async (input) => {
            await real.pushCommit(input);

            if (!lost) {
              lost = true;
              throw new Error('The answer was lost');
            }
          },
        },
      });
      const { agent } = reviewAgent({ during: writes('both sides\n') });
      const { run } = await workReview({ db, claim, fake, agent });

      expect(lost).toBe(true);
      expect(run?.status).toBe('succeeded');
      expect(remote.parentsOf(remote.tip())).toEqual([tip, head]);
    });
  },
);
