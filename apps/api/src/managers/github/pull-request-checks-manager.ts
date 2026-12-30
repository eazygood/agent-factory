import type { Knex } from 'knex';

import { withTransaction } from '../../adapters/postgres-adapter.ts';
import type { GithubPort } from '../../entities/run-ports.ts';
import type { Repo } from '../../entities/repo.ts';
import type { Logger } from '../../types.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';
import { findCandidatesByRepo } from './merge-conflict-candidates.ts';
import type { Candidate } from './merge-conflict-candidates.ts';

// Fixed text, never a check's name or output: the number is the only value in the payload.
const FLIPS = {
  failed: {
    type: 'pull_request_checks_failed',
    message: 'Checks failed on the pull request',
  },
  passed: {
    type: 'pull_request_checks_passed',
    message: 'Checks passed on the pull request',
  },
} as const;

// The flag decides who records: the conditional update changes a row for one caller only.
const recordFlip = ({
  db,
  candidate,
  hasFailedChecks,
  actor,
}: {
  db: Knex;
  candidate: Candidate;
  hasFailedChecks: boolean;
  actor: string;
}): Promise<boolean> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const { ticket, run, pullRequestNumber } = candidate;
      const changed = await ticketManager.updateOneFailedChecks({
        db: trx,
        ticketId: ticket.id,
        hasFailedChecks,
      });

      if (!changed) {
        return false;
      }

      const flip = hasFailedChecks ? FLIPS.failed : FLIPS.passed;

      await timelineManager.recordEvent({
        db: trx,
        event: {
          ticketId: ticket.id,
          runId: run.id,
          type: flip.type,
          actor,
          message: flip.message,
          simulated: false,
          payload: { pullRequestNumber },
        },
      });

      return true;
    },
  });

const refreshOne = async ({
  db,
  github,
  token,
  repo,
  candidate,
  actor,
}: {
  db: Knex;
  github: GithubPort;
  token: string;
  repo: Repo;
  candidate: Candidate;
  actor: string;
}): Promise<boolean> => {
  const checks = await github.fetchPullRequestChecks({
    token,
    repo: `${repo.owner}/${repo.name}`,
    number: candidate.pullRequestNumber,
  });

  if (checks === 'pending' || checks === 'closed') {
    return false;
  }

  return recordFlip({ db, candidate, hasFailedChecks: checks === 'failed', actor });
};

// One pass over the tickets waiting in review, as the merge conflict pass is: read the check runs
// of each pull request's latest commit and record a change of answer. Returns how many tickets
// changed. A failure for one repo or ticket is logged and the pass goes on.
export const refreshFailedChecks = async ({
  db,
  github,
  actor,
  logger,
}: {
  db: Knex;
  github: GithubPort;
  actor: string;
  logger: Logger;
}): Promise<number> => {
  const groups = await findCandidatesByRepo({ db });
  let flipped = 0;

  for (const { repo, candidates } of groups) {
    let token: string;

    try {
      token = await github.mintInstallationToken({
        installationId: repo.installationId as number,
        repo: `${repo.owner}/${repo.name}`,
      });
    } catch (error: unknown) {
      logger.error({ err: error, repoId: repo.id }, 'checks refresh could not get a token');
      continue;
    }

    for (const candidate of candidates) {
      try {
        if (await refreshOne({ db, github, token, repo, candidate, actor })) {
          flipped += 1;
        }
      } catch (error: unknown) {
        logger.error({ err: error, ticketId: candidate.ticket.id }, 'checks refresh failed');
      }
    }
  }

  return flipped;
};
