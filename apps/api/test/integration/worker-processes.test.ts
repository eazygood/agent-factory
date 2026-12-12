import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { SIGINT_DEBOUNCE_MS, SIGINT_EXIT_CODE } from '../../src/entities/run-constants.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countEvents } from '../support/db-reads.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { spawnWorker } from '../support/spawn-worker.ts';
import type { SpawnedWorker } from '../support/spawn-worker.ts';
import { waitFor } from '../support/wait-for.ts';

const FAST_WORKER_ENV = { WORKER_POLL_INTERVAL_MS: '50', SIMULATED_STEP_DELAY_MS: '20' };
const SLOW_STEP_DELAY_MS = '300';
// Long enough that the run is still going when the second SIGINT lands.
const VERY_SLOW_STEP_DELAY_MS = '5000';
const SECOND_SIGINT_MARGIN_MS = 200;
const RUN_TIMEOUT_MS = 15_000;
const CLAIM_TIMEOUT_MS = 10_000;
const WAIT_INTERVAL_MS = 50;
const CLAIM_WAIT_INTERVAL_MS = 20;
const TEST_TIMEOUT_MS = 30_000;

type Row = Record<string, unknown>;

describe('worker processes', () => {
  const db = useMigratedDatabase();
  const spawned: SpawnedWorker[] = [];

  const start = ({ workerId, env }: { workerId: string; env: NodeJS.ProcessEnv }) => {
    const worker = spawnWorker({ workerId, env });

    spawned.push(worker);

    return worker;
  };

  afterEach(async () => {
    spawned.forEach(({ child }) => child.kill('SIGKILL'));
    await Promise.all(spawned.map(({ exited }) => exited));
    spawned.length = 0;
  });

  it(
    'lets exactly one of two worker processes claim and finish the run',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const workers = ['worker-test-a', 'worker-test-b'].map((workerId) =>
        start({ workerId, env: FAST_WORKER_ENV }),
      );

      await Promise.all(workers.map((worker) => worker.started));
      await intakeIssue({ db, intake: sampleIntake() });
      await waitFor({
        check: async () => (await db<Row>(DbTables.Runs).first())?.status === 'succeeded',
        timeoutMs: RUN_TIMEOUT_MS,
        intervalMs: WAIT_INTERVAL_MS,
      });
      workers.forEach((worker) => worker.child.kill('SIGTERM'));

      expect(await Promise.all(workers.map((worker) => worker.exited))).toEqual([0, 0]);
      const claims = await db<Row>(DbTables.Events).where({ type: 'run_claimed' });

      expect(claims).toHaveLength(1);
      expect(['worker-test-a', 'worker-test-b']).toContain(claims[0]?.actor);
      expect(await countEvents({ db, type: 'run_finished' })).toBe(1);
    },
  );

  it(
    'finishes the run in flight before exiting on SIGTERM',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const worker = start({
        workerId: 'worker-test-a',
        env: { ...FAST_WORKER_ENV, SIMULATED_STEP_DELAY_MS: SLOW_STEP_DELAY_MS },
      });

      await worker.started;
      await intakeIssue({ db, intake: sampleIntake() });
      await waitFor({
        check: async () => (await countEvents({ db, type: 'run_claimed' })) === 1,
        timeoutMs: CLAIM_TIMEOUT_MS,
        intervalMs: CLAIM_WAIT_INTERVAL_MS,
      });
      worker.child.kill('SIGTERM');

      expect(await worker.exited).toBe(0);
      expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'succeeded' });
      expect(await countEvents({ db, type: 'run_finished' })).toBe(1);
    },
  );

  // pnpm forwards the terminal's SIGINT to the worker, so Ctrl-C delivers it twice.
  it(
    'finishes the run in flight when SIGINT arrives twice',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const worker = start({
        workerId: 'worker-test-a',
        env: { ...FAST_WORKER_ENV, SIMULATED_STEP_DELAY_MS: SLOW_STEP_DELAY_MS },
      });

      await worker.started;
      await intakeIssue({ db, intake: sampleIntake() });
      await waitFor({
        check: async () => (await countEvents({ db, type: 'run_claimed' })) === 1,
        timeoutMs: CLAIM_TIMEOUT_MS,
        intervalMs: CLAIM_WAIT_INTERVAL_MS,
      });
      worker.child.kill('SIGINT');
      worker.child.kill('SIGINT');

      expect(await worker.exited).toBe(0);
      expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'succeeded' });
      expect(await countEvents({ db, type: 'run_finished' })).toBe(1);
    },
  );

  it(
    'exits at once with 130 on a second SIGINT after the debounce, without finishing the run',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const worker = start({
        workerId: 'worker-test-a',
        env: { ...FAST_WORKER_ENV, SIMULATED_STEP_DELAY_MS: VERY_SLOW_STEP_DELAY_MS },
      });

      await worker.started;
      await intakeIssue({ db, intake: sampleIntake() });
      await waitFor({
        check: async () => (await countEvents({ db, type: 'run_claimed' })) === 1,
        timeoutMs: CLAIM_TIMEOUT_MS,
        intervalMs: CLAIM_WAIT_INTERVAL_MS,
      });
      worker.child.kill('SIGINT');
      await sleep(SIGINT_DEBOUNCE_MS + SECOND_SIGINT_MARGIN_MS);
      worker.child.kill('SIGINT');

      expect(await worker.exited).toBe(SIGINT_EXIT_CODE);
      expect(await db<Row>(DbTables.Runs).first()).toMatchObject({ status: 'running' });
      expect(await countEvents({ db, type: 'run_finished' })).toBe(0);
    },
  );
});
