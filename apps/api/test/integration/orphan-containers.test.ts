import { afterEach, describe, expect, it, vi } from 'vitest';

import { startMaintenance } from '../../src/worker/headless-maintenance.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { containerOf, fakeJanitor } from '../support/fake-janitor.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { WORKER } from '../support/github-run-fixtures.ts';
import {
  TEST_INTERVALS,
  TEST_TIMEOUT_MS,
  WAIT_INTERVAL_MS,
  WAIT_TIMEOUT_MS,
  recordingLogger,
} from '../support/headless-worker-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  OTHER_WORKER,
  readRunRow,
  setHeartbeatAge,
  startHeadlessRun,
} from '../support/run-lease-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';

const STALE_AGE = '10 minutes';
const MISSING_RUN_ID = 987_654;
const SECRET_TEXT = 'the daemon said ghs_secret_token_123';

type Janitor = ReturnType<typeof fakeJanitor>;

const failureOf = (): Error => Object.assign(new Error(SECRET_TEXT), { code: 'ECONNREFUSED' });

describe('orphan container cleanup', { timeout: TEST_TIMEOUT_MS }, () => {
  const db = useMigratedDatabase();
  const stops: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(stops.splice(0).map((stop) => stop()));
  });

  const until = ({ check }: { check: () => boolean | Promise<boolean> }) =>
    waitFor({
      check: async () => check(),
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: WAIT_INTERVAL_MS,
    });

  const untilRequeued = ({ runId }: { runId: number }) =>
    until({ check: async () => (await readRunRow({ db, runId })).status === 'queued' });

  const startWith = ({
    janitor,
    logger = recordingLogger(),
  }: {
    janitor: Partial<Janitor['port']>;
    logger?: ReturnType<typeof recordingLogger>;
  }) => {
    const { ports } = fakeRunPorts({ janitor });
    const maintenance = startMaintenance({
      db,
      ports,
      workerId: WORKER,
      intervals: TEST_INTERVALS,
      logger,
    });

    stops.push(maintenance.stop);

    return { logger };
  };

  const runOf = async ({
    number,
    workerId = OTHER_WORKER,
  }: {
    number: number;
    workerId?: string;
  }) => (await startHeadlessRun({ db, number, workerId })).runId;

  const finish = ({ runId, status }: { runId: number; status: 'failed' | 'succeeded' }) =>
    db(DbTables.Runs).where({ id: runId }).update({ status });

  it('removes containers of failed, finished, missing and stale runs; keeps a running run with a fresh heartbeat', async () => {
    const failed = await runOf({ number: 1 });
    const succeeded = await runOf({ number: 2 });
    const stale = await runOf({ number: 3 });
    const fresh = await runOf({ number: 4 });

    await finish({ runId: failed, status: 'failed' });
    await finish({ runId: succeeded, status: 'succeeded' });
    await setHeartbeatAge({ db, runId: stale, age: STALE_AGE });

    const janitor = fakeJanitor({
      containers: [
        containerOf({ name: 'agent-factory-agent-failed', runId: failed, workerId: OTHER_WORKER }),
        containerOf({ name: 'agent-factory-check-done', runId: succeeded, workerId: OTHER_WORKER }),
        containerOf({ name: 'agent-factory-agent-missing', runId: MISSING_RUN_ID }),
        containerOf({ name: 'agent-factory-export-stale', runId: stale, workerId: OTHER_WORKER }),
        containerOf({ name: 'agent-factory-agent-nolabel', runId: null }),
        containerOf({ name: 'agent-factory-agent-fresh', runId: fresh, workerId: OTHER_WORKER }),
      ],
    });
    const { logger } = startWith({ janitor: janitor.port });

    await until({ check: () => janitor.removals().length > 0 });

    expect(janitor.removedNames()).toEqual([
      'agent-factory-agent-failed',
      'agent-factory-agent-missing',
      'agent-factory-agent-nolabel',
      'agent-factory-check-done',
      'agent-factory-export-stale',
    ]);
    expect(logger.at('info')).toContainEqual({
      level: 'info',
      details: { workerId: WORKER, removed: 5 },
      message: 'removed orphaned agent containers',
    });
    expect(JSON.stringify(logger.entries)).not.toContain('agent-factory-');
  });

  it('at start removes containers labelled with its own worker id', async () => {
    const own = await runOf({ number: 5, workerId: WORKER });
    const other = await runOf({ number: 6 });
    const janitor = fakeJanitor({
      containers: [
        containerOf({ name: 'agent-factory-agent-own', runId: own, workerId: WORKER }),
        containerOf({ name: 'agent-factory-agent-other', runId: other, workerId: OTHER_WORKER }),
      ],
    });

    startWith({ janitor: janitor.port });
    await until({ check: () => janitor.removals().length > 0 });

    expect(janitor.removedNames()).toEqual(['agent-factory-agent-own']);
  });

  it('after a sweep that requeued a run it cleans again, and then keeps its own worker live containers', async () => {
    const own = await runOf({ number: 7, workerId: WORKER });
    const janitor = fakeJanitor();

    startWith({ janitor: janitor.port });
    await until({ check: () => janitor.lists() >= 1 });

    janitor.appear({ name: 'agent-factory-agent-own', runId: own, workerId: WORKER });
    const expired = await runOf({ number: 8 });

    janitor.appear({ name: 'agent-factory-agent-gone', runId: expired, workerId: OTHER_WORKER });
    await setHeartbeatAge({ db, runId: expired, age: STALE_AGE });

    await untilRequeued({ runId: expired });
    await until({ check: () => janitor.removals().length > 0 });

    expect(janitor.removedNames()).toEqual(['agent-factory-agent-gone']);
  });

  it.each([
    {
      failing: 'list',
      janitor: () => ({
        listManaged: vi.fn().mockRejectedValueOnce(failureOf()).mockResolvedValue([]),
      }),
    },
    {
      failing: 'remove',
      janitor: () => ({
        listManaged: vi
          .fn()
          .mockResolvedValueOnce([
            containerOf({ name: 'agent-factory-agent-x', runId: MISSING_RUN_ID }),
          ])
          .mockResolvedValue([]),
        remove: vi.fn().mockRejectedValueOnce(failureOf()),
      }),
    },
  ])('a janitor error is logged and does not stop the sweep ($failing)', async ({ janitor }) => {
    const expired = await runOf({ number: 9 });
    const logger = recordingLogger();
    const port = janitor();

    await setHeartbeatAge({ db, runId: expired, age: STALE_AGE });
    startWith({ janitor: port, logger });

    await untilRequeued({ runId: expired });
    await until({ check: () => port.listManaged.mock.calls.length >= 2 });

    expect(logger.at('error')).toEqual([
      { level: 'error', details: { code: 'ECONNREFUSED' }, message: 'container cleanup failed' },
    ]);
    expect(JSON.stringify(logger.entries)).not.toContain(SECRET_TEXT);

    const later = await runOf({ number: 10 });

    await setHeartbeatAge({ db, runId: later, age: STALE_AGE });
    await untilRequeued({ runId: later });
  });
});
