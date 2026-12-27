import { beforeEach, describe, expect, it } from 'vitest';

import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import {
  PULL_NUMBER,
  REVIEWED_COMMIT,
  REVIEW_ID,
  requestChanges,
  seedReviewTicket,
} from '../support/github-outcome-fixtures.ts';
import {
  disconnectTriggerRepo,
  readRows,
  seedFinishedRuns,
} from '../support/github-trigger-fixtures.ts';
import { WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const DELIVERY_ID = 'review-1';
const REQUESTED = `Changes requested on pull request #${PULL_NUMBER}`;

describe('github pull_request_review with changes requested', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const review = (options: Omit<Parameters<typeof requestChanges>[0], 'app'> = {}) =>
    requestChanges({ app: app(), ...options });
  const runs = () => readRows({ db: db(), table: DbTables.Runs });
  const stages = async () =>
    (await readRows({ db: db(), table: DbTables.Tickets })).map(({ stage }) => stage);
  const eventsSinceSeed = async () =>
    (await readRows({ db: db(), table: DbTables.Events })).slice(seededEvents);
  let seeded: { ticketId: number; runId: number };
  let seededEvents: number;

  beforeEach(async () => {
    seeded = await seedReviewTicket({ app: app() });
    seededEvents = (await readRows({ db: db(), table: DbTables.Events })).length;
  });

  it.each(['review', 'failed'])('queues one run for a ticket in %s', async (stage) => {
    await db()(DbTables.Tickets).update({ stage });

    const response = await review({ deliveryId: DELIVERY_ID });

    expect(response.statusCode).toBe(202);
    expect(await runs()).toEqual([
      expect.objectContaining({ id: seeded.runId }),
      expect.objectContaining({
        status: 'queued',
        agent: 'claude-headless',
        review_id: String(REVIEW_ID),
        reviewed_commit: REVIEWED_COMMIT,
      }),
    ]);
    expect(await eventsSinceSeed()).toEqual([
      expect.objectContaining({
        type: 'run_queued',
        actor: 'github-webhook',
        simulated: false,
        message: REQUESTED,
        payload: { source: 'webhook', deliveryId: DELIVERY_ID },
      }),
    ]);
    expect(await stages()).toEqual(['queued']);
  });

  it.each([
    ['a sender who is not allowed', () => review({ sender: 'stranger' })],
    ['a closed pull request', () => review({ state: 'closed' })],
    ['an unknown pull request', () => review({ number: PULL_NUMBER + 1 })],
    [
      'a disconnected repository',
      async () => {
        await disconnectTriggerRepo({ app: app() });
        return review();
      },
    ],
    [
      'a ticket that is done',
      async () => {
        await db()(DbTables.Tickets).update({ stage: 'done' });
        return review();
      },
    ],
  ])('ignores %s', async (_label, act) => {
    const response = await act();

    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await runs()).toHaveLength(1);
    expect(await eventsSinceSeed()).toEqual([]);
  });

  it.each(['queued', 'running'])('starts nothing while a run is %s', async (status) => {
    await db()(DbTables.Runs).update({ status });

    await review();

    expect(await runs()).toHaveLength(1);
    expect(await eventsSinceSeed()).toEqual([
      expect.objectContaining({
        type: 'duplicate_ignored',
        message: `${REQUESTED}, not started: a run is already active. Request changes again when it finishes.`,
      }),
    ]);
  });

  it('starts nothing past the daily run limit', async () => {
    await seedFinishedRuns({ db: db(), count: MAX_RUNS_PER_REPO_PER_DAY - 1 });

    await review();

    expect(await runs()).toHaveLength(MAX_RUNS_PER_REPO_PER_DAY);
    expect(await eventsSinceSeed()).toEqual([
      expect.objectContaining({
        type: 'duplicate_ignored',
        message: `${REQUESTED}, not started: the daily run limit for this repository is reached`,
      }),
    ]);
    expect(await stages()).toContain('review');
  });

  it('queues one run when the same delivery arrives twice', async () => {
    await review({ deliveryId: DELIVERY_ID });
    const second = await review({ deliveryId: DELIVERY_ID });

    expect(second.json()).toEqual({ duplicate: true });
    expect(await runs()).toHaveLength(2);
  });
});
