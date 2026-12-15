import type { Knex } from 'knex';
import { afterEach } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import type { ModelAccessHost } from '../../src/entities/run-ports.ts';
import type { Logger } from '../../src/types.ts';
import { runHeadlessWorker, type HeadlessIntervals } from '../../src/worker/headless-worker.ts';
import { fakeModelProxy } from './fake-model-proxy.ts';
import { fakeRunPorts, type FakeRunPorts } from './fake-run-ports.ts';
import { OWNER, WORKER, headlessAgent } from './github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  blockingAgent,
  recordingLogger,
  settled,
  type BlockingAgent,
} from './headless-worker-fixtures.ts';

const RENEWAL_SQL = 'update "runs" set "heartbeat_at"';

export type StartedWorker = { controller: AbortController; done: Promise<void> };

type StartInput = {
  fake?: FakeRunPorts;
  agent?: CodingAgent;
  proxy?: ModelAccessHost;
  intervals?: Partial<HeadlessIntervals>;
  logger?: Logger;
};

// Every worker a test starts is stopped and awaited afterwards, and every blocking agent is
// released, so one test's worker never works the next test's rows.
export const useHeadlessWorkers = ({ db }: { db: Knex }) => {
  const workers: StartedWorker[] = [];
  const blockers: BlockingAgent[] = [];
  const renewalListeners: ((query: { sql: string }) => void)[] = [];

  afterEach(async () => {
    blockers.forEach(({ release }) => release());
    workers.forEach(({ controller }) => controller.abort());
    renewalListeners.forEach((listener) => db.removeListener('query', listener));
    await Promise.all(workers.map(({ done }) => settled({ promise: done })));
    workers.length = 0;
    blockers.length = 0;
    renewalListeners.length = 0;
  });

  const start = ({
    fake = fakeRunPorts(),
    agent = headlessAgent(),
    proxy = fakeModelProxy(),
    intervals = {},
    logger = recordingLogger(),
  }: StartInput = {}): StartedWorker => {
    const controller = new AbortController();
    const done = runHeadlessWorker({
      db,
      ports: fake.ports,
      agent,
      proxy,
      workerId: WORKER,
      owner: OWNER,
      secrets: [],
      signal: controller.signal,
      logger,
      intervals: { ...TEST_INTERVALS, ...intervals },
    });
    const worker = { controller, done };

    workers.push(worker);

    return worker;
  };

  const blocking = (): BlockingAgent => {
    const blocker = blockingAgent();

    blockers.push(blocker);

    return blocker;
  };

  // Counts the heartbeat writes the database sees, so a test can say renewals stopped.
  const countRenewals = (): (() => number) => {
    let renewals = 0;
    const listener = ({ sql }: { sql: string }) => {
      renewals += sql.startsWith(RENEWAL_SQL) ? 1 : 0;
    };

    db.on('query', listener);
    renewalListeners.push(listener);

    return () => renewals;
  };

  return { start, blocking, countRenewals };
};
