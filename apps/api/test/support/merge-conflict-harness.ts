import type { Knex } from 'knex';
import { beforeEach } from 'vitest';

import type { PullRequestMergeStatus } from '../../src/entities/github-pull-request-types.ts';
import { githubManager, ticketManager } from '../../src/managers/index.ts';
import { fakeRunPorts, type FakeRunPorts } from './fake-run-ports.ts';
import { capturingLogger, readEvents, WORKER } from './github-run-fixtures.ts';
import { useMigratedDatabase } from './integration-db.ts';
import { seedReviewTicket as seedReviewTicketIn } from './merge-conflict-fixtures.ts';
import { seedConfigRepo } from './repo-config-fixtures.ts';

export const FETCH_STATUS = 'github.fetchPullRequestMergeStatus';

type MergeConflictHarness = {
  db: Knex;
  statuses: Map<number, PullRequestMergeStatus | Error>;
  currentFake: () => FakeRunPorts;
  seedReviewTicket: (
    input: Omit<Parameters<typeof seedReviewTicketIn>[0], 'db'>,
  ) => ReturnType<typeof seedReviewTicketIn>;
  refresh: (options?: { logger?: ReturnType<typeof capturingLogger> }) => Promise<number>;
  hasConflicts: (input: { ticketId: number }) => Promise<boolean>;
  conflictEvents: (input: { ticketId: number }) => ReturnType<typeof readEvents>;
};

// One connected repo, a fake GitHub whose answer per pull request number a test sets in
// `statuses` (anything unset is mergeable), and the helpers both manager test files share.
export const useMergeConflictHarness = (): MergeConflictHarness => {
  const db = useMigratedDatabase();
  const statuses = new Map<number, PullRequestMergeStatus | Error>();
  let fake: FakeRunPorts;

  beforeEach(async () => {
    statuses.clear();
    fake = fakeRunPorts({
      github: {
        fetchPullRequestMergeStatus: ({ number }) => {
          const status = statuses.get(number) ?? 'mergeable';

          return status instanceof Error ? Promise.reject(status) : Promise.resolve(status);
        },
      },
    });
    await seedConfigRepo({ db });
  });

  return {
    db,
    statuses,
    currentFake: () => fake,
    seedReviewTicket: (input) => seedReviewTicketIn({ db, ...input }),
    refresh: ({ logger = capturingLogger() } = {}) =>
      githubManager.mergeConflictManager.refreshMergeConflicts({
        db,
        github: fake.ports.github,
        actor: WORKER,
        logger,
      }),
    hasConflicts: async ({ ticketId }) =>
      (await ticketManager.findOne({ db, ticketId }))!.hasMergeConflicts,
    conflictEvents: async ({ ticketId }) =>
      (await readEvents({ db, ticketId })).filter(({ type }) =>
        type.startsWith('pull_request_con'),
      ),
  };
};
