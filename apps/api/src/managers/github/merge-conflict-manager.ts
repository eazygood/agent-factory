import type { Knex } from 'knex';

import { withTransaction } from '../../adapters/postgres-adapter.ts';
import type { GithubPort } from '../../entities/run-ports.ts';
import type { Repo } from '../../entities/repo.ts';
import type { Logger } from '../../types.ts';
import * as ticketManager from '../ticket-manager.ts';
import * as timelineManager from '../timeline-manager.ts';
import { findCandidatesByRepo } from './merge-conflict-candidates.ts';
import type { Candidate } from './merge-conflict-candidates.ts';

// Fixed text, never anything GitHub sent: the number is the only value that goes in the payload.
const FLIPS = {
  conflicting: {
    type: 'pull_request_conflicted',
    message: 'The pull request has merge conflicts',
  },
  mergeable: {
    type: 'pull_request_conflicts_cleared',
    message: 'The pull request no longer has merge conflicts',
  },
} as const;

// The flag decides who records: the conditional update changes a row for one caller only, so two
// workers that see the same change write one event between them.
const recordFlip = ({
  db,
  candidate,
  hasMergeConflicts,
  actor,
}: {
  db: Knex;
  candidate: Candidate;
  hasMergeConflicts: boolean;
  actor: string;
}): Promise<boolean> =>
  withTransaction({
    db,
    callback: async (trx) => {
      const { ticket, run, pullRequestNumber } = candidate;
      const changed = await ticketManager.updateOneMergeConflicts({
        db: trx,
        ticketId: ticket.id,
        hasMergeConflicts,
      });

      if (!changed) {
        return false;
      }

      const flip = hasMergeConflicts ? FLIPS.conflicting : FLIPS.mergeable;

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
  const status = await github.fetchPullRequestMergeStatus({
    token,
    repo: `${repo.owner}/${repo.name}`,
    number: candidate.pullRequestNumber,
  });

  if (status === 'unknown' || status === 'closed') {
    return false;
  }

  return recordFlip({ db, candidate, hasMergeConflicts: status === 'conflicting', actor });
};

const refreshRepo = async ({
  db,
  github,
  repo,
  candidates,
  actor,
  logger,
}: {
  db: Knex;
  github: GithubPort;
  repo: Repo;
  candidates: Candidate[];
  actor: string;
  logger: Logger;
}): Promise<number> => {
  let token: string;

  try {
    token = await github.mintInstallationToken({
      installationId: repo.installationId as number,
      repo: `${repo.owner}/${repo.name}`,
    });
  } catch (error: unknown) {
    logger.error({ err: error, repoId: repo.id }, 'merge conflict check could not get a token');

    return 0;
  }

  let flipped = 0;

  for (const candidate of candidates) {
    try {
      if (await refreshOne({ db, github, token, repo, candidate, actor })) {
        flipped += 1;
      }
    } catch (error: unknown) {
      logger.error(
        { err: error, ticketId: candidate.ticket.id },
        'merge conflict check failed for a ticket',
      );
    }
  }

  return flipped;
};

// One pass over the tickets waiting in review: ask GitHub whether each pull request still merges
// into the default branch and record a change of answer. Returns how many tickets changed. A
// failure for one repo or ticket is logged and the pass goes on, so a bad pull request cannot hide
// the others. Nothing here ends up on the timeline but the fixed messages above.
export const refreshMergeConflicts = async ({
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
    flipped += await refreshRepo({ db, github, repo, candidates, actor, logger });
  }

  return flipped;
};
