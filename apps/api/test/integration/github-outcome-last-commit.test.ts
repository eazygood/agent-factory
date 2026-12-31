import { beforeEach, describe, expect, it } from 'vitest';

import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import {
  closePullRequest,
  seedRetryRun,
  seedReviewTicket,
} from '../support/github-outcome-fixtures.ts';
import type { ClosedOptions } from '../support/github-outcome-fixtures.ts';
import { readRows } from '../support/github-trigger-fixtures.ts';
import { WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const SOMEONE_ELSES_COMMIT = 'e'.repeat(40);

describe('who pushed the last commit of a closed pull request', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const close = (options: ClosedOptions) => closePullRequest({ app: app(), ...options });
  const outcomeEvents = async () =>
    (await readRows({ db: app().db, table: DbTables.Events })).filter(
      ({ type }) => type === 'pull_request_merged',
    );
  let seeded: { ticketId: number; runId: number };

  beforeEach(async () => {
    seeded = await seedReviewTicket({ app: app() });
  });

  it('records that someone else pushed the last commit', async () => {
    await close({ merged: true, headCommit: SOMEONE_ELSES_COMMIT });

    expect(await outcomeEvents()).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ headPushedByFactory: false }) as unknown,
      }),
    ]);
  });

  it("counts a commit an earlier run of the ticket pushed as the factory's", async () => {
    await seedRetryRun({ app: app(), ticketId: seeded.ticketId });
    await close({ merged: true });

    expect(await outcomeEvents()).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ headPushedByFactory: true }) as unknown,
      }),
    ]);
  });
});
