import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';

import { DbTables } from '../../src/repositories/db-tables.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  connectTriggerRepo,
  labelIssue,
  readRows,
} from './github-trigger-fixtures.ts';
import { TEST_OWNER, deliver } from './github-webhook-fixtures.ts';

export const PULL_NUMBER = 7;
export const FACTORY_HEAD_REF = `factory/issue-${TRIGGER_ISSUE_NUMBER}-run-1`;
export const OTHER_REPO = { id: 502, fullName: `${TEST_OWNER}/beta` };

const INSTALLATION_ID = 7001;

export type ClosedOptions = {
  repoId?: number;
  number?: number;
  merged?: boolean;
  headRef?: string;
  deliveryId?: string;
};

export const pullRequestClosed = ({
  repoId = TRIGGER_REPO.id,
  number = PULL_NUMBER,
  merged = false,
  headRef = FACTORY_HEAD_REF,
}: Omit<ClosedOptions, 'deliveryId'> = {}) => ({
  action: 'closed',
  number,
  pull_request: { number, merged, head: { ref: headRef } },
  repository: { id: repoId, name: TRIGGER_REPO.name, owner: { login: TEST_OWNER } },
});

export const closePullRequest = ({
  app,
  deliveryId,
  ...options
}: ClosedOptions & { app: FastifyInstance }) =>
  deliver({ app, event: 'pull_request', payload: pullRequestClosed(options), deliveryId });

// A second connected repo, so a pull request number can be tried against the wrong repo.
export const connectOtherRepo = ({ app }: { app: FastifyInstance }) =>
  deliver({
    app,
    event: 'installation_repositories',
    payload: {
      action: 'added',
      installation: { id: INSTALLATION_ID, account: { login: TEST_OWNER } },
      repositories_added: [{ id: OTHER_REPO.id, full_name: OTHER_REPO.fullName }],
    },
  });

// What a finished run that opened a pull request leaves behind: a succeeded run holding the
// pull request number, and its ticket waiting in review.
export const seedReviewTicket = async ({
  app,
}: {
  app: FastifyInstance;
}): Promise<{ ticketId: number; runId: number }> => {
  const db: Knex = app.db;

  await connectTriggerRepo({ app });
  await labelIssue({ app });
  await db(DbTables.Tickets).update({ stage: 'review' });
  await db(DbTables.Runs).update({
    status: 'succeeded',
    branch: FACTORY_HEAD_REF,
    pull_request_number: PULL_NUMBER,
    pull_request_url: `https://github.com/${TRIGGER_REPO.fullName}/pull/${PULL_NUMBER}`,
  });

  const [ticket] = await readRows({ db, table: DbTables.Tickets });
  const [run] = await readRows({ db, table: DbTables.Runs });

  return { ticketId: ticket?.id as number, runId: run?.id as number };
};
