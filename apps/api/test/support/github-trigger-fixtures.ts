import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { TEST_OWNER, deliver } from './github-webhook-fixtures.ts';

export const FACTORY_LABEL_NAME = 'factory';
export const TRIGGER_REPO = { id: 501, name: 'alpha', fullName: `${TEST_OWNER}/alpha` };
export const TRIGGER_ISSUE_NUMBER = 5;
export const TRIGGER_TITLE = 'Preserve input order in mapLimit';

const INSTALLATION_ID = 7001;
const SEEDED_ISSUE_NUMBER_START = 9000;

type Row = Record<string, unknown>;

type LabeledOptions = {
  label?: string;
  sender?: string;
  number?: number;
  title?: string;
  body?: string | null;
};

export const issuesLabeled = ({
  label = FACTORY_LABEL_NAME,
  sender = TEST_OWNER,
  number = TRIGGER_ISSUE_NUMBER,
  title = TRIGGER_TITLE,
  body = 'Keep the order.',
}: LabeledOptions = {}) => ({
  action: 'labeled',
  label: { name: label },
  sender: { login: sender },
  repository: { id: TRIGGER_REPO.id, name: TRIGGER_REPO.name, owner: { login: TEST_OWNER } },
  issue: { number, title, body, labels: [{ name: label }] },
});

const installation = { id: INSTALLATION_ID, account: { login: TEST_OWNER } };

export const connectTriggerRepo = ({ app }: { app: FastifyInstance }) =>
  deliver({
    app,
    event: 'installation',
    payload: {
      action: 'created',
      installation,
      repositories: [{ id: TRIGGER_REPO.id, full_name: TRIGGER_REPO.fullName }],
    },
  });

export const disconnectTriggerRepo = ({ app }: { app: FastifyInstance }) =>
  deliver({ app, event: 'installation', payload: { action: 'deleted', installation } });

export type LabelIssueOptions = LabeledOptions & { deliveryId?: string };

export const labelIssue = ({
  app,
  deliveryId,
  ...options
}: LabelIssueOptions & { app: FastifyInstance }) =>
  deliver({ app, event: 'issues', payload: issuesLabeled(options), deliveryId });

export const readRows = ({ db, table }: { db: Knex; table: string }) =>
  db<Row>(table).orderBy('id');

// One finished run on each of `count` other tickets of the connected repo: they count towards the
// daily cap without holding the active-run slot of any ticket under test.
export const seedFinishedRuns = async ({
  db,
  count,
  createdAt = new Date(),
  repoGithubId = TRIGGER_REPO.id,
}: {
  db: Knex;
  count: number;
  createdAt?: Date;
  repoGithubId?: number;
}): Promise<void> => {
  const repo = await db(DbTables.Repos)
    .where({ github_id: repoGithubId })
    .first<{ id: number }>('id');
  const tickets = await db(DbTables.Tickets)
    .insert(
      Array.from({ length: count }, (_, index) => ({
        repo_id: repo?.id,
        issue_number: SEEDED_ISSUE_NUMBER_START + index,
        title: 'Seeded for the daily cap',
        stage: 'done',
      })),
    )
    .returning<{ id: number }[]>('id');

  await db(DbTables.Runs).insert(
    tickets.map(({ id }) => ({
      ticket_id: id,
      status: 'succeeded',
      agent: 'claude-headless',
      created_at: createdAt,
    })),
  );
};
