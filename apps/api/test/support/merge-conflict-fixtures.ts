import type { Knex } from 'knex';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { sampleIntake } from './intake-fixtures.ts';
import { CONFIG_REPO } from './repo-config-fixtures.ts';

export const CONFLICTED_MESSAGE = 'The pull request has merge conflicts';
export const CLEARED_MESSAGE = 'The pull request no longer has merge conflicts';

export const pullRequestNumberOf = ({ issueNumber }: { issueNumber: number }): number =>
  issueNumber + 100;

// A ticket as a finished run leaves it: waiting in review, its latest run holding the pull
// request. The repo must be connected already; `pullRequestNumber: null` is a run with none.
export const seedReviewTicket = async ({
  db,
  issueNumber,
  repo = CONFIG_REPO,
  pullRequestNumber = pullRequestNumberOf({ issueNumber }),
}: {
  db: Knex;
  issueNumber: number;
  repo?: typeof CONFIG_REPO;
  pullRequestNumber?: number | null;
}): Promise<{ ticketId: number; runId: number }> => {
  const { ticketId } = await intakeIssue({
    db,
    intake: sampleIntake({ ...repo, number: issueNumber }),
  });

  await db(DbTables.Tickets).where({ id: ticketId }).update({ stage: 'review' });

  const [run] = await db(DbTables.Runs)
    .where({ ticket_id: ticketId })
    .update({
      status: 'succeeded',
      pull_request_number: pullRequestNumber,
      pull_request_url:
        pullRequestNumber &&
        `https://github.com/${repo.owner}/${repo.name}/pull/${pullRequestNumber}`,
    })
    .returning<{ id: number }[]>('id');

  return { ticketId, runId: run!.id };
};
