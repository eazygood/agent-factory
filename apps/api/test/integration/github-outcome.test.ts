import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countAllTables } from '../support/db-reads.ts';
import {
  type ClosedOptions,
  FACTORY_HEAD_REF,
  OTHER_REPO,
  PULL_NUMBER,
  closePullRequest,
  connectOtherRepo,
  pullRequestClosed,
  seedOtherRepoRun,
  seedRetryRun,
  seedReviewTicket,
} from '../support/github-outcome-fixtures.ts';
import {
  TRIGGER_TITLE,
  disconnectTriggerRepo,
  labelIssue,
  readRows,
} from '../support/github-trigger-fixtures.ts';
import { WEBHOOK_ENV, deliver } from '../support/github-webhook-fixtures.ts';

const MERGED_DELIVERY_ID = 'outcome-merged-1';
const CLOSED_DELIVERY_ID = 'outcome-closed-1';
const RELABEL_DELIVERY_ID = 'outcome-relabel-1';
const UNKNOWN_PULL_NUMBER = 8;
const UNKNOWN_REPO_ID = 999;

describe('github pull_request.closed', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const close = (options: ClosedOptions = {}) => closePullRequest({ app: app(), ...options });
  const ticketStage = async () =>
    (await readRows({ db: db(), table: DbTables.Tickets })).map(({ stage }) => stage);
  const outcomeEvents = async () =>
    (await readRows({ db: db(), table: DbTables.Events })).filter(({ type }) =>
      ['pull_request_merged', 'pull_request_closed'].includes(type as string),
    );
  let seeded: { ticketId: number; runId: number };

  beforeEach(async () => {
    seeded = await seedReviewTicket({ app: app() });
  });

  it('moves a merged pull request ticket to done and records one event', async () => {
    const response = await close({ merged: true, deliveryId: MERGED_DELIVERY_ID });

    expect(response.statusCode).toBe(202);
    expect(await ticketStage()).toEqual(['done']);
    expect(await outcomeEvents()).toEqual([
      expect.objectContaining({
        ticket_id: seeded.ticketId,
        run_id: seeded.runId,
        type: 'pull_request_merged',
        actor: 'github-webhook',
        simulated: false,
        message: `Pull request #${PULL_NUMBER} merged`,
        payload: { source: 'webhook', deliveryId: MERGED_DELIVERY_ID },
      }),
    ]);
  });

  it('moves a pull request closed without merging to failed and records one event', async () => {
    const response = await close({ merged: false, deliveryId: CLOSED_DELIVERY_ID });

    expect(response.statusCode).toBe(202);
    expect(await ticketStage()).toEqual(['failed']);
    expect(await outcomeEvents()).toEqual([
      expect.objectContaining({
        ticket_id: seeded.ticketId,
        run_id: seeded.runId,
        type: 'pull_request_closed',
        actor: 'github-webhook',
        simulated: false,
        message: `Pull request #${PULL_NUMBER} closed without merging`,
        payload: { source: 'webhook', deliveryId: CLOSED_DELIVERY_ID },
      }),
    ]);
  });

  it('a merge of a shared PR is recorded on the latest run', async () => {
    const latestRunId = await seedRetryRun({ app: app(), ticketId: seeded.ticketId });

    await close({ merged: true });

    expect(await ticketStage()).toEqual(['done']);
    expect(await outcomeEvents()).toEqual([
      expect.objectContaining({ run_id: latestRunId, type: 'pull_request_merged' }),
    ]);
  });

  it('does not record a merge on a later run of another repository with the same number', async () => {
    await seedOtherRepoRun({ app: app() });
    await close({ merged: true });

    expect(await outcomeEvents()).toEqual([expect.objectContaining({ run_id: seeded.runId })]);
  });

  it('leaves the run as it was', async () => {
    await close({ merged: false });

    expect(await readRows({ db: db(), table: DbTables.Runs })).toEqual([
      expect.objectContaining({ id: seeded.runId, status: 'succeeded' }),
    ]);
  });

  it('lets a relabel after a closed pull request queue a new run', async () => {
    await close({ merged: false });

    const response = await labelIssue({ app: app(), deliveryId: RELABEL_DELIVERY_ID });

    expect(response.statusCode).toBe(202);
    expect(await readRows({ db: db(), table: DbTables.Runs })).toEqual([
      expect.objectContaining({ id: seeded.runId, status: 'succeeded' }),
      expect.objectContaining({ status: 'queued', agent: 'claude-headless' }),
    ]);
    expect(await readRows({ db: db(), table: DbTables.Tickets })).toEqual([
      expect.objectContaining({ title: TRIGGER_TITLE, stage: 'queued' }),
    ]);
  });

  it('still records the outcome after the repository was disconnected', async () => {
    await disconnectTriggerRepo({ app: app() });

    const response = await close({ merged: true });

    expect(response.statusCode).toBe(202);
    expect(await ticketStage()).toEqual(['done']);
  });

  it('records one event when the same delivery arrives twice', async () => {
    const first = await close({ merged: true, deliveryId: MERGED_DELIVERY_ID });
    const second = await close({ merged: true, deliveryId: MERGED_DELIVERY_ID });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ duplicate: true });
    expect(await outcomeEvents()).toHaveLength(1);
  });

  it('ignores a pull request that is not from a factory branch', async () => {
    const before = await countAllTables({ db: db() });
    const response = await close({ merged: true, headRef: 'feature/add-thing' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await ticketStage()).toEqual(['review']);
    expect(await outcomeEvents()).toEqual([]);
    expect(await countAllTables({ db: db() })).toEqual({
      ...before,
      deliveries: before.deliveries + 1,
    });
  });

  it('ignores a pull request number no run opened', async () => {
    const response = await close({ merged: true, number: UNKNOWN_PULL_NUMBER });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await ticketStage()).toEqual(['review']);
    expect(await outcomeEvents()).toEqual([]);
  });

  it('does not match the number against another connected repository', async () => {
    await connectOtherRepo({ app: app() });

    const response = await close({ merged: true, repoId: OTHER_REPO.id });

    expect(response.statusCode).toBe(200);
    expect(await ticketStage()).toEqual(['review']);
    expect(await outcomeEvents()).toEqual([]);
  });

  it('does not match the number against a repository that is not connected', async () => {
    const response = await close({ merged: true, repoId: UNKNOWN_REPO_ID });

    expect(response.statusCode).toBe(200);
    expect(await ticketStage()).toEqual(['review']);
    expect(await outcomeEvents()).toEqual([]);
  });

  it('refuses an unreadable payload and changes nothing', async () => {
    const before = await countAllTables({ db: db() });
    const payload = pullRequestClosed({ merged: true, headRef: FACTORY_HEAD_REF });
    const response = await deliver({
      app: app(),
      event: 'pull_request',
      payload: { ...payload, pull_request: { ...payload.pull_request, merged: 'yes' } },
    });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await ticketStage()).toEqual(['review']);
    expect(await countAllTables({ db: db() })).toEqual(before);
  });
});
