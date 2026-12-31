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
export const FACTORY_HEAD_REF = `factory/issue-${TRIGGER_ISSUE_NUMBER}`;
export const OTHER_REPO = { id: 502, fullName: `${TEST_OWNER}/beta` };

export const FACTORY_COMMIT = 'f'.repeat(40);

const INSTALLATION_ID = 7001;
const PULL_REQUEST_URL = `https://github.com/${TRIGGER_REPO.fullName}/pull/${PULL_NUMBER}`;
const OTHER_REPO_PULL_REQUEST_URL = `https://github.com/${OTHER_REPO.fullName}/pull/${PULL_NUMBER}`;

export type ClosedOptions = {
  repoId?: number;
  number?: number;
  merged?: boolean;
  headRef?: string;
  headCommit?: string;
  deliveryId?: string;
};

export const pullRequestClosed = ({
  repoId = TRIGGER_REPO.id,
  number = PULL_NUMBER,
  merged = false,
  headRef = FACTORY_HEAD_REF,
  headCommit = FACTORY_COMMIT,
}: Omit<ClosedOptions, 'deliveryId'> = {}) => ({
  action: 'closed',
  number,
  pull_request: { number, merged, head: { ref: headRef, sha: headCommit } },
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
    pull_request_url: PULL_REQUEST_URL,
    pushed_commits: [FACTORY_COMMIT],
  });

  const [ticket] = await readRows({ db, table: DbTables.Tickets });
  const [run] = await readRows({ db, table: DbTables.Runs });

  return { ticketId: ticket?.id as number, runId: run?.id as number };
};

// A retry reuses the ticket's branch and pull request, so its run holds the same number.
export const seedRetryRun = async ({
  app,
  ticketId,
}: {
  app: FastifyInstance;
  ticketId: number;
}): Promise<number> => {
  const [run] = await app
    .db(DbTables.Runs)
    .insert({
      ticket_id: ticketId,
      status: 'succeeded',
      agent: 'claude-headless',
      branch: FACTORY_HEAD_REF,
      pull_request_number: PULL_NUMBER,
      pull_request_url: PULL_REQUEST_URL,
    })
    .returning<{ id: number }[]>('id');

  return run?.id as number;
};

// Connects the other repository and gives it a later run holding the same pull request number.
export const seedOtherRepoRun = async ({ app }: { app: FastifyInstance }): Promise<void> => {
  const db: Knex = app.db;

  await connectOtherRepo({ app });

  const repo = await db(DbTables.Repos)
    .where({ github_id: OTHER_REPO.id })
    .first<{ id: number }>('id');
  const [ticket] = await db(DbTables.Tickets)
    .insert({
      repo_id: repo?.id,
      issue_number: TRIGGER_ISSUE_NUMBER,
      title: 'Same pull request number, other repository',
      stage: 'review',
    })
    .returning<{ id: number }[]>('id');

  await db(DbTables.Runs).insert({
    ticket_id: ticket?.id,
    status: 'succeeded',
    agent: 'claude-headless',
    pull_request_number: PULL_NUMBER,
    pull_request_url: OTHER_REPO_PULL_REQUEST_URL,
  });
};

// `merged` is not a boolean, so the webhook schema refuses the whole payload.
export const deliverUnreadablePullRequestClosed = ({ app }: { app: FastifyInstance }) => {
  const payload = pullRequestClosed({ merged: true });

  return deliver({
    app,
    event: 'pull_request',
    payload: { ...payload, pull_request: { ...payload.pull_request, merged: 'yes' } },
  });
};

export const REVIEW_ID = 2_500_000_000;
export const REVIEWED_COMMIT = 'a'.repeat(40);

export const requestChanges = ({
  app,
  deliveryId,
  sender = TEST_OWNER,
  number = PULL_NUMBER,
  state = 'open',
}: {
  app: FastifyInstance;
  deliveryId?: string;
  sender?: string;
  number?: number;
  state?: 'open' | 'closed';
}) =>
  deliver({
    app,
    event: 'pull_request_review',
    deliveryId,
    payload: {
      action: 'submitted',
      review: {
        id: REVIEW_ID,
        state: 'changes_requested',
        commit_id: REVIEWED_COMMIT,
        body: 'Secret review text',
      },
      pull_request: { number, state, head: { ref: FACTORY_HEAD_REF } },
      repository: { id: TRIGGER_REPO.id },
      sender: { login: sender },
    },
  });
