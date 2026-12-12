import { beforeEach, describe, expect, it } from 'vitest';

import { ISSUE_BODY_SNAPSHOT_MAX_LENGTH } from '../../src/entities/github-webhook.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/github-trigger-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countEvents, countRows } from '../support/db-reads.ts';
import { fakeAgent } from '../support/fake-agent.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  connectTriggerRepo,
  labelIssue,
  readRows,
  seedFinishedRuns,
} from '../support/github-trigger-fixtures.ts';
import { WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const BODY_EXCESS_LENGTH = 10_000;
const OVERSIZED_BODY_LENGTH = ISSUE_BODY_SNAPSHOT_MAX_LENGTH + BODY_EXCESS_LENGTH;
const TWO_DAYS_MS = 2 * 86_400_000;

describe('github factory label limits', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const label = (options: { body?: string | null } = {}) => labelIssue({ app: app(), ...options });
  const readTicketBodies = async () =>
    (await readRows({ db: db(), table: DbTables.Tickets })).map((ticket) => ticket.body);
  const seedRuns = (options: { count: number; createdAt?: Date }) =>
    seedFinishedRuns({ db: db(), ...options });
  const hasTicketForIssue = async () =>
    (await readRows({ db: db(), table: DbTables.Tickets })).some(
      (ticket) => ticket.issue_number === TRIGGER_ISSUE_NUMBER,
    );

  beforeEach(async () => {
    await connectTriggerRepo({ app: app() });
  });

  it('stops at the daily cap', async () => {
    await seedRuns({ count: MAX_RUNS_PER_REPO_PER_DAY });

    const response = await label();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await hasTicketForIssue()).toBe(false);
    expect(await countRows({ db: db(), table: DbTables.Events })).toBe(0);
  });

  it('still queues a run just under the daily cap', async () => {
    await seedRuns({ count: MAX_RUNS_PER_REPO_PER_DAY - 1 });

    const response = await label();

    expect(response.statusCode).toBe(202);
    expect(await hasTicketForIssue()).toBe(true);
  });

  it('does not count runs older than a day', async () => {
    await seedRuns({
      count: MAX_RUNS_PER_REPO_PER_DAY,
      createdAt: new Date(Date.now() - TWO_DAYS_MS),
    });

    const response = await label();

    expect(response.statusCode).toBe(202);
    expect(await hasTicketForIssue()).toBe(true);
  });

  it('stores a null body as null', async () => {
    await label({ body: null });

    expect(await readTicketBodies()).toEqual([null]);
  });

  it('cuts a body past the snapshot limit', async () => {
    await label({ body: 'x'.repeat(OVERSIZED_BODY_LENGTH) });

    const [body] = await readTicketBodies();

    expect(body).toHaveLength(ISSUE_BODY_SNAPSHOT_MAX_LENGTH);
  });

  it('is never claimed by the simulated worker', async () => {
    await label();

    const claim = await claimNextRun({ db: db(), workerId: 'worker-a', agent: fakeAgent() });

    expect(claim).toBeNull();
    expect(await readRows({ db: db(), table: DbTables.Runs })).toEqual([
      expect.objectContaining({ status: 'queued', agent: 'claude-headless' }),
    ]);
    expect(await countEvents({ db: db(), type: 'run_claimed' })).toBe(0);
  });
});
