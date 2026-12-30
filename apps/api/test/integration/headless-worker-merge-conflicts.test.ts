import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PullRequestMergeStatus } from '../../src/entities/github-pull-request-types.ts';
import { ticketManager } from '../../src/managers/index.ts';
import * as runLeaseManager from '../../src/managers/run-lease-manager.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { readEvents } from '../support/github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  queueRun,
  recordingLogger,
  settled,
} from '../support/headless-worker-fixtures.ts';
import { useHeadlessWorkers } from '../support/headless-worker-harness.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import {
  CLEARED_MESSAGE,
  CONFLICTED_MESSAGE,
  seedReviewTicket,
} from '../support/merge-conflict-fixtures.ts';
import { seedConfigRepo } from '../support/repo-config-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const LONG_POLL_MS = 600_000;
const TICKS_TO_WATCH = 6;
const REVIEW_ISSUE = 12;
const QUEUED_ISSUE = 51;

describe('runHeadlessWorker: the merge conflict check', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const workers = useHeadlessWorkers({ db });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const until = ({ check }: { check: () => boolean | Promise<boolean> }) =>
    waitFor({
      check: async () => check(),
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  const portsAnswering = ({ answer }: { answer: () => Promise<PullRequestMergeStatus> }) =>
    fakeRunPorts({ github: { fetchPullRequestMergeStatus: answer } });

  const hasConflicts = async ({ ticketId }: { ticketId: number }) =>
    (await ticketManager.findOne({ db, ticketId }))!.hasMergeConflicts;

  const seedReview = async () => {
    await seedConfigRepo({ db });

    return seedReviewTicket({ db, issueNumber: REVIEW_ISSUE });
  };

  it('flags a review ticket whose pull request conflicts, and clears it when it stops', async () => {
    const { ticketId } = await seedReview();
    let status: PullRequestMergeStatus = 'conflicting';

    workers.start({
      fake: portsAnswering({ answer: () => Promise.resolve(status) }),
      intervals: { pollMs: LONG_POLL_MS },
    });
    await until({ check: () => hasConflicts({ ticketId }) });

    status = 'mergeable';
    await until({ check: async () => !(await hasConflicts({ ticketId })) });

    const events = await readEvents({ db, ticketId });

    expect(events.map(({ message }) => message)).toEqual(
      expect.arrayContaining([CONFLICTED_MESSAGE, CLEARED_MESSAGE]),
    );
    expect(events.filter(({ type }) => type === 'pull_request_conflicted')).toHaveLength(1);
  });

  it('logs a failed check and goes on checking and working', async () => {
    const { ticketId } = await seedReview();
    const queued = await queueRun({ db, number: QUEUED_ISSUE });
    const logger = recordingLogger();
    let failing = true;

    workers.start({
      logger,
      fake: portsAnswering({
        answer: () =>
          failing ? Promise.reject(new Error('GitHub is down')) : Promise.resolve('conflicting'),
      }),
    });
    await until({ check: () => logger.at('error').length > 0 });
    failing = false;
    await until({ check: () => hasConflicts({ ticketId }) });
    await until({
      check: async () => (await readRunRow({ db, runId: queued.runId })).status === 'succeeded',
    });

    expect(logger.at('error')[0]?.message).toBe('merge conflict check failed for a ticket');
  });

  it('does not stack checks, and a slow check holds up neither lease sweeps nor runs', async () => {
    const sweep = vi.spyOn(runLeaseManager, 'sweepExpiredRuns');
    let asked = 0;
    let release: (status: PullRequestMergeStatus) => void = () => undefined;

    await seedReview();

    const { runId } = await queueRun({ db, number: QUEUED_ISSUE });
    const worker = workers.start({
      fake: portsAnswering({
        answer: () => {
          asked += 1;

          return new Promise<PullRequestMergeStatus>((resolve) => {
            release = resolve;
          });
        },
      }),
    });

    await until({ check: async () => (await readRunRow({ db, runId })).status === 'succeeded' });
    await sleep(TEST_INTERVALS.sweepMs * TICKS_TO_WATCH);

    expect(asked).toBe(1);
    expect(sweep.mock.calls.length).toBeGreaterThan(2);

    release('mergeable');
    worker.controller.abort();
    await settled({ promise: worker.done });
  });

  it('waits for a check that is under way before it finishes stopping', async () => {
    const worker = await seedReview().then(() => {
      let release: (status: PullRequestMergeStatus) => void = () => undefined;
      let asked = false;

      return {
        release: (status: PullRequestMergeStatus) => release(status),
        asked: () => asked,
        started: workers.start({
          fake: portsAnswering({
            answer: () => {
              asked = true;

              return new Promise<PullRequestMergeStatus>((resolve) => {
                release = resolve;
              });
            },
          }),
          intervals: { pollMs: LONG_POLL_MS },
        }),
      };
    });
    let stopped = false;

    await until({ check: () => worker.asked() });
    worker.started.controller.abort();
    void worker.started.done.then(() => {
      stopped = true;
    });
    await sleep(TEST_INTERVALS.sweepMs * 2);

    expect(stopped).toBe(false);

    worker.release('mergeable');
    await settled({ promise: worker.started.done });

    expect(stopped).toBe(true);
  });
});
