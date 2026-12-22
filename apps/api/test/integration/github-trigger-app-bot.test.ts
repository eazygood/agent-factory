import { beforeEach, describe, expect, it } from 'vitest';

import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countRows } from '../support/db-reads.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  connectTriggerRepo,
  disconnectTriggerRepo,
  labelIssue,
  readRows,
  seedFinishedRuns,
} from '../support/github-trigger-fixtures.ts';
import { TEST_OWNER, WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const APP_SLUG = 'factory-app';
const APP_BOT_LOGIN = `${APP_SLUG}[bot]`;
const OTHER_BOT_LOGIN = 'other-app[bot]';
const ISSUE_REFERENCE = `${TEST_OWNER}/${TRIGGER_REPO.name}#${TRIGGER_ISSUE_NUMBER}`;
const IGNORED = { status: 'ignored' };

describe('github factory label trigger with the App bot', () => {
  const { app } = useApiApp({ env: { ...WEBHOOK_ENV, GITHUB_APP_SLUG: APP_SLUG } });
  const db = () => app().db;
  const labelAs = ({ sender }: { sender: string }) => labelIssue({ app: app(), sender });
  const ticketCount = () => countRows({ db: db(), table: DbTables.Tickets });

  beforeEach(async () => {
    await connectTriggerRepo({ app: app() });
  });

  it("a label from the factory's bot queues a ticket", async () => {
    const response = await labelAs({ sender: APP_BOT_LOGIN });

    expect(response.statusCode).toBe(202);
    expect(await ticketCount()).toBe(1);
    expect(await readRows({ db: db(), table: DbTables.Events })).toEqual([
      expect.objectContaining({
        type: 'ticket_created',
        actor: 'github-webhook',
        message: `Ticket created from ${ISSUE_REFERENCE}, labelled by ${APP_BOT_LOGIN}`,
      }),
      expect.objectContaining({ type: 'run_queued', actor: 'github-webhook' }),
    ]);
  });

  it("matches the bot's login case-insensitively", async () => {
    const response = await labelAs({ sender: 'Factory-App[bot]' });

    expect(response.statusCode).toBe(202);
    expect(await ticketCount()).toBe(1);
  });

  it('ignores another bot', async () => {
    const response = await labelAs({ sender: OTHER_BOT_LOGIN });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(IGNORED);
    expect(await ticketCount()).toBe(0);
  });

  it('ignores the bot slug without the [bot] suffix', async () => {
    const response = await labelAs({ sender: APP_SLUG });

    expect(response.json()).toEqual(IGNORED);
    expect(await ticketCount()).toBe(0);
  });

  it('still accepts an allowlisted human sender', async () => {
    const response = await labelAs({ sender: TEST_OWNER });

    expect(response.statusCode).toBe(202);
    expect(await ticketCount()).toBe(1);
  });

  it("still stops the factory's bot on another label", async () => {
    const response = await labelIssue({ app: app(), sender: APP_BOT_LOGIN, label: 'bug' });

    expect(response.json()).toEqual(IGNORED);
    expect(await ticketCount()).toBe(0);
  });

  it("still stops the factory's bot at the daily cap", async () => {
    await seedFinishedRuns({ db: db(), count: MAX_RUNS_PER_REPO_PER_DAY });

    const response = await labelAs({ sender: APP_BOT_LOGIN });

    expect(response.json()).toEqual(IGNORED);
    expect(await readRows({ db: db(), table: DbTables.Events })).toEqual([]);
  });

  it("still stops the factory's bot on a disconnected repo", async () => {
    await disconnectTriggerRepo({ app: app() });

    const response = await labelAs({ sender: APP_BOT_LOGIN });

    expect(response.json()).toEqual(IGNORED);
    expect(await ticketCount()).toBe(0);
  });
});

describe('github factory label trigger without GITHUB_APP_SLUG', () => {
  const { app } = useApiApp({ env: { ...WEBHOOK_ENV, GITHUB_APP_SLUG: undefined } });

  beforeEach(async () => {
    await connectTriggerRepo({ app: app() });
  });

  it("ignores the factory's bot", async () => {
    const response = await labelIssue({ app: app(), sender: APP_BOT_LOGIN });

    expect(response.json()).toEqual(IGNORED);
    expect(await countRows({ db: app().db, table: DbTables.Tickets })).toBe(0);
  });

  it('still accepts an allowlisted sender', async () => {
    const response = await labelIssue({ app: app(), sender: TEST_OWNER });

    expect(response.statusCode).toBe(202);
  });
});
