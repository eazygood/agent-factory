import { beforeEach, describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countEvents, countRows } from '../support/db-reads.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  TRIGGER_TITLE,
  type LabelIssueOptions,
  connectTriggerRepo,
  disconnectTriggerRepo,
  labelIssue,
  readRows,
} from '../support/github-trigger-fixtures.ts';
import { TEST_OWNER, WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';
import { patchRepoConfig } from '../support/repo-config-request.ts';

const DELIVERY_ID = 'trigger-delivery-1';
const ISSUE_REFERENCE = `${TEST_OWNER}/${TRIGGER_REPO.name}#${TRIGGER_ISSUE_NUMBER}`;
const WEBHOOK_PAYLOAD = { source: 'webhook', deliveryId: DELIVERY_ID };

describe('github factory label trigger', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const label = (options: LabelIssueOptions = {}) => labelIssue({ app: app(), ...options });
  const counts = async () => ({
    tickets: await countRows({ db: db(), table: DbTables.Tickets }),
    runs: await countRows({ db: db(), table: DbTables.Runs }),
    events: await countRows({ db: db(), table: DbTables.Events }),
  });

  describe('with a connected repo', () => {
    beforeEach(async () => {
      await connectTriggerRepo({ app: app() });
    });

    it('queues a headless run for an allowlisted factory label', async () => {
      const response = await label({ deliveryId: DELIVERY_ID });

      expect(response.statusCode).toBe(202);
      expect(await readRows({ db: db(), table: DbTables.Tickets })).toEqual([
        expect.objectContaining({
          issue_number: TRIGGER_ISSUE_NUMBER,
          title: TRIGGER_TITLE,
          body: 'Keep the order.',
          labels: ['factory'],
          stage: 'queued',
        }),
      ]);
      const runs = await readRows({ db: db(), table: DbTables.Runs });

      expect(runs).toEqual([
        expect.objectContaining({ status: 'queued', agent: 'claude-headless' }),
      ]);
      expect(await readRows({ db: db(), table: DbTables.Events })).toEqual([
        expect.objectContaining({
          type: 'ticket_created',
          run_id: null,
          actor: 'github-webhook',
          simulated: false,
          message: `Ticket created from ${ISSUE_REFERENCE}, labelled by ${TEST_OWNER}`,
          payload: WEBHOOK_PAYLOAD,
        }),
        expect.objectContaining({
          type: 'run_queued',
          run_id: runs[0]?.id,
          actor: 'github-webhook',
          simulated: false,
          message: 'Run queued',
          payload: WEBHOOK_PAYLOAD,
        }),
      ]);
    });

    it('matches label and sender case-insensitively', async () => {
      const response = await label({ label: 'Factory', sender: 'Factory-Owner' });

      expect(response.statusCode).toBe(202);
      expect((await counts()).tickets).toBe(1);
    });

    it('accepts a sender added with repo:configure', async () => {
      const [repo] = await readRows({ db: db(), table: DbTables.Repos });
      const before = await label({ sender: 'alice' });

      const patch = await patchRepoConfig({
        app: app(),
        repoId: repo?.id as number,
        payload: { allow: ['Alice'] },
      });
      const after = await label({ sender: 'alice' });

      expect(before.json()).toEqual({ status: 'ignored' });
      expect(patch.statusCode).toBe(200);
      expect(after.statusCode).toBe(202);
      expect(await counts()).toEqual({ tickets: 1, runs: 1, events: 2 });
    });

    it('ignores other labels', async () => {
      const response = await label({ label: 'bug' });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ignored' });
      expect(await counts()).toEqual({ tickets: 0, runs: 0, events: 0 });
    });

    it('ignores a sender outside the allowlist', async () => {
      const response = await label({ sender: 'stranger' });

      expect(response.statusCode).toBe(200);
      expect(await counts()).toEqual({ tickets: 0, runs: 0, events: 0 });
    });

    it('records a duplicate when a run is already active', async () => {
      await label();
      const response = await label();

      expect(response.statusCode).toBe(202);
      expect(await counts()).toEqual({ tickets: 1, runs: 1, events: 3 });
      expect(await readRows({ db: db(), table: DbTables.Events })).toEqual([
        expect.objectContaining({ type: 'ticket_created' }),
        expect.objectContaining({ type: 'run_queued' }),
        expect.objectContaining({
          type: 'duplicate_ignored',
          run_id: null,
          actor: 'github-webhook',
          simulated: false,
          message: `Label on ${ISSUE_REFERENCE} ignored: a run is already active`,
        }),
      ]);
    });

    it('creates one ticket and one run for two concurrent deliveries', async () => {
      const responses = await Promise.all([label(), label()]);

      expect(responses.map((response) => response.statusCode)).toEqual([202, 202]);
      expect(await counts()).toEqual({ tickets: 1, runs: 1, events: 3 });
      expect(await countEvents({ db: db(), type: 'duplicate_ignored' })).toBe(1);
    });
  });

  it('ignores a disconnected repo', async () => {
    await connectTriggerRepo({ app: app() });
    await disconnectTriggerRepo({ app: app() });

    const response = await label();

    expect(response.statusCode).toBe(200);
    expect(await counts()).toEqual({ tickets: 0, runs: 0, events: 0 });
  });

  it('ignores a repo that was never connected', async () => {
    const response = await label();

    expect(response.statusCode).toBe(200);
    expect(await counts()).toEqual({ tickets: 0, runs: 0, events: 0 });
  });
});
