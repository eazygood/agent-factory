import type { RunStatus, TicketStage } from '@agent-factory/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { countRows } from '../support/db-reads.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  TRIGGER_TITLE,
  connectTriggerRepo,
  labelIssue,
  readRows,
} from '../support/github-trigger-fixtures.ts';
import { TEST_OWNER, WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const NEW_TITLE = 'A new title after the relabel';
const RETRY_DELIVERY_ID = 'trigger-retry-1';
const ISSUE_REFERENCE = `${TEST_OWNER}/${TRIGGER_REPO.name}#${TRIGGER_ISSUE_NUMBER}`;

describe('github factory label on a ticket that already exists', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const db = () => app().db;
  const label = (options: { title?: string; deliveryId?: string } = {}) =>
    labelIssue({ app: app(), ...options });
  const setStates = async ({ ticket, run }: { ticket: TicketStage; run: RunStatus }) => {
    await db()(DbTables.Tickets).update({ stage: ticket });
    await db()(DbTables.Runs).update({ status: run });
  };
  const lastEvent = async () => (await readRows({ db: db(), table: DbTables.Events })).at(-1);

  beforeEach(async () => {
    await connectTriggerRepo({ app: app() });
    await label();
  });

  it('retries a failed ticket with a fresh snapshot', async () => {
    await setStates({ ticket: 'failed', run: 'failed' });

    const response = await label({ title: NEW_TITLE, deliveryId: RETRY_DELIVERY_ID });
    const runs = await readRows({ db: db(), table: DbTables.Runs });

    expect(response.statusCode).toBe(202);
    expect(runs).toEqual([
      expect.objectContaining({ status: 'failed' }),
      expect.objectContaining({ status: 'queued', agent: 'claude-headless' }),
    ]);
    expect(await readRows({ db: db(), table: DbTables.Tickets })).toEqual([
      expect.objectContaining({ title: NEW_TITLE, stage: 'queued' }),
    ]);
    expect(await lastEvent()).toMatchObject({
      type: 'run_queued',
      run_id: runs[1]?.id,
      actor: 'github-webhook',
      simulated: false,
      message: 'Run queued again after a failure',
      payload: { source: 'webhook', deliveryId: RETRY_DELIVERY_ID },
    });
  });

  it('ignores a relabel from review and keeps the snapshot', async () => {
    await setStates({ ticket: 'review', run: 'succeeded' });

    const response = await label({ title: NEW_TITLE });

    expect(response.statusCode).toBe(202);
    expect(await countRows({ db: db(), table: DbTables.Runs })).toBe(1);
    expect(await readRows({ db: db(), table: DbTables.Tickets })).toEqual([
      expect.objectContaining({ title: TRIGGER_TITLE, stage: 'review' }),
    ]);
    expect(await lastEvent()).toMatchObject({ type: 'duplicate_ignored' });
  });

  it.each([
    ['in_progress', 'running', 'a run is already active'],
    ['review', 'succeeded', 'the ticket is in review'],
    ['done', 'succeeded', 'the ticket is done'],
  ] as const)('explains a relabel of a %s ticket', async (ticket, run, reason) => {
    await setStates({ ticket, run });

    await label();

    expect(await lastEvent()).toMatchObject({
      type: 'duplicate_ignored',
      message: `Label on ${ISSUE_REFERENCE} ignored: ${reason}`,
    });
    expect(await countRows({ db: db(), table: DbTables.Runs })).toBe(1);
  });

  it('leaves a failed ticket untouched when another delivery already queued its run', async () => {
    await setStates({ ticket: 'failed', run: 'queued' });

    await label({ title: NEW_TITLE });

    expect(await countRows({ db: db(), table: DbTables.Runs })).toBe(1);
    expect(await readRows({ db: db(), table: DbTables.Tickets })).toEqual([
      expect.objectContaining({ title: TRIGGER_TITLE, stage: 'failed' }),
    ]);
    expect(await lastEvent()).toMatchObject({
      type: 'duplicate_ignored',
      message: `Label on ${ISSUE_REFERENCE} ignored: a run is already active`,
    });
  });
});
