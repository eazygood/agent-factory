import { describe, expect, it } from 'vitest';

import * as repoManager from '../../src/managers/repo-manager.ts';
import { capturingLogger, readEvents } from '../support/github-run-fixtures.ts';
import { pullRequestNumberOf } from '../support/merge-conflict-fixtures.ts';
import { FETCH_STATUS, useMergeConflictHarness } from '../support/merge-conflict-harness.ts';

const MINT_TOKEN = 'github.mintInstallationToken';
const GAMMA_REPO = 'factory-owner/gamma';
const DELTA_REPO = { githubId: 888, owner: 'factory-owner', name: 'delta' };
const DELTA_FULL_NAME = 'factory-owner/delta';
const DELTA_INSTALLATION_ID = 8002;
const GAMMA_INSTALLATION_ID = 8001;

describe('merge conflict manager across repos and failures', () => {
  const { db, statuses, currentFake, seedReviewTicket, refresh, hasConflicts, conflictEvents } =
    useMergeConflictHarness();

  it('mints one token per repo and asks for the pull request in that repo', async () => {
    await repoManager.upsertConnected({
      db,
      repo: DELTA_REPO,
      installationId: DELTA_INSTALLATION_ID,
      owner: DELTA_REPO.owner,
    });
    await seedReviewTicket({ issueNumber: 12 });
    await seedReviewTicket({ issueNumber: 13 });
    await seedReviewTicket({ issueNumber: 14, repo: DELTA_REPO });

    await refresh();

    const fetches = currentFake().inputsOf(FETCH_STATUS) as { repo: string; token: string }[];
    const tokensFor = ({ repo }: { repo: string }) =>
      new Set(fetches.filter((fetch) => fetch.repo === repo).map(({ token }) => token));

    expect(currentFake().inputsOf(MINT_TOKEN)).toHaveLength(2);
    expect(fetches).toHaveLength(3);
    expect(tokensFor({ repo: GAMMA_REPO }).size).toBe(1);
    expect(tokensFor({ repo: DELTA_FULL_NAME }).size).toBe(1);
    expect(fetches.filter(({ repo }) => repo === GAMMA_REPO)).toHaveLength(2);
    expect(new Set(fetches.map(({ token }) => token)).size).toBe(2);
  });

  it('skips a repo that is no longer connected', async () => {
    const { ticketId } = await seedReviewTicket({ issueNumber: 12 });

    statuses.set(pullRequestNumberOf({ issueNumber: 12 }), 'conflicting');
    await repoManager.updateManyStatus({
      db,
      installationId: GAMMA_INSTALLATION_ID,
      githubIds: null,
      status: 'disconnected',
    });

    await expect(refresh()).resolves.toBe(0);
    expect(currentFake().namesOf()).toEqual([]);
    expect(await hasConflicts({ ticketId })).toBe(false);
  });

  it('keeps checking the other tickets when one fails, and logs without writing the error', async () => {
    const broken = await seedReviewTicket({ issueNumber: 12 });
    const healthy = await seedReviewTicket({ issueNumber: 13 });
    const logger = capturingLogger();

    statuses.set(pullRequestNumberOf({ issueNumber: 12 }), new Error('token ghs_secret rejected'));
    statuses.set(pullRequestNumberOf({ issueNumber: 13 }), 'conflicting');

    await expect(refresh({ logger })).resolves.toBe(1);
    expect(await hasConflicts({ ticketId: healthy.ticketId })).toBe(true);
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]?.details).toMatchObject({ ticketId: broken.ticketId });
    expect(JSON.stringify(await readEvents({ db, ticketId: broken.ticketId }))).not.toContain(
      'ghs_secret',
    );
  });

  it('records one event when two workers see the same conflict at once', async () => {
    const { ticketId } = await seedReviewTicket({ issueNumber: 12 });

    statuses.set(pullRequestNumberOf({ issueNumber: 12 }), 'conflicting');

    const flipped = await Promise.all([refresh(), refresh()]);

    expect(flipped.sort()).toEqual([0, 1]);
    expect(await conflictEvents({ ticketId })).toHaveLength(1);
  });
});
