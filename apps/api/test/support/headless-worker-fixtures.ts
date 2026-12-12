import type { Knex } from 'knex';
import { setTimeout as sleep } from 'node:timers/promises';

import { HEADLESS_AGENT_NAME, type CodingAgent } from '../../src/entities/coding-agent.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import type { Logger } from '../../src/types.ts';
import type { HeadlessIntervals } from '../../src/worker/headless-worker.ts';
import { ISSUE_NUMBER, TESTS_CHECK, headlessAgent } from './github-run-fixtures.ts';
import { sampleIntake } from './intake-fixtures.ts';
import { CONFIG_REPO, seedConfigRepo, storeConfig } from './repo-config-fixtures.ts';

// Tens of milliseconds, so a test sees several heartbeats and sweeps in well under a second.
// The lease is long: a worker's own sweep must never fail the run it is working.
export const TEST_INTERVALS: HeadlessIntervals = {
  heartbeatMs: 25,
  sweepMs: 50,
  pollMs: 20,
  leaseMs: 60_000,
};

export const WAIT_TIMEOUT_MS = 5_000;
export const WAIT_INTERVAL_MS = 10;
export const TEST_TIMEOUT_MS = 20_000;
const STOP_GUARD_MS = 5_000;

export type LogEntry = { level: 'info' | 'warn' | 'error'; details: object; message: string };
export type RecordingLogger = Logger & {
  entries: LogEntry[];
  at: (level: LogEntry['level']) => LogEntry[];
};

export const recordingLogger = (): RecordingLogger => {
  const entries: LogEntry[] = [];
  const record =
    (level: LogEntry['level']) =>
    (details: object, message: string): void => {
      entries.push({ level, details, message });
    };

  return {
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    entries,
    at: (level) => entries.filter((entry) => entry.level === level),
  };
};

// A queued run for the headless agent in a connected repo that has checks, as intake leaves it.
export const queueRun = async ({
  db,
  number = ISSUE_NUMBER,
  agent = HEADLESS_AGENT_NAME,
}: {
  db: Knex;
  number?: number;
  agent?: string | null;
}): Promise<{ ticketId: number; runId: number }> => {
  const repo = await seedConfigRepo({ db });

  await storeConfig({ db, repoId: repo.id, checks: [TESTS_CHECK] });

  const { ticketId } = await intakeIssue({
    db,
    intake: {
      ...sampleIntake({ ...CONFIG_REPO, number }),
      ...(agent === null ? {} : { agent }),
    },
  });
  const run = await db(DbTables.Runs).where({ ticket_id: ticketId }).first<{ id: number }>('id');

  return { ticketId, runId: run.id };
};

export type BlockingAgent = {
  agent: CodingAgent;
  entered: Promise<void>;
  aborted: () => boolean;
  release: () => void;
};

// Works until its signal aborts, which is the only way a real agent learns it must stop, or
// until the test releases it, as an agent that finished its work would return.
export const blockingAgent = (): BlockingAgent => {
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  let received: AbortSignal | null = null;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const agent = headlessAgent({
    workTicket: ({ signal }) =>
      new Promise((resolve) => {
        const stop = () => resolve({ status: 'failed', message: 'The agent was stopped' });

        received = signal;
        release = () => resolve({ status: 'succeeded', message: 'The agent finished' });
        signal.addEventListener('abort', stop, { once: true });

        if (signal.aborted) {
          stop();

          return;
        }

        enter();
      }),
  });

  return { agent, entered, aborted: () => received?.aborted ?? false, release: () => release() };
};

// Resolves with the promise's value, or fails the test when it has not settled in time, so a
// worker that cannot be stopped is a failure rather than a hung suite.
export const settled = async <Value>({
  promise,
  ms = STOP_GUARD_MS,
}: {
  promise: Promise<Value>;
  ms?: number;
}): Promise<Value> => {
  const guard = new AbortController();
  const timeout = sleep(ms, undefined, { signal: guard.signal }).then(() => {
    throw new Error(`Did not settle within ${ms}ms`);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    guard.abort();
  }
};
