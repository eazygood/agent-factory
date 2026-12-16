import type { Knex } from 'knex';

import type { ModelAccessHost } from '../../src/entities/run-ports.ts';
import { runHeadlessWorker } from '../../src/worker/headless-worker.ts';
import type { FakeRunPorts } from './fake-run-ports.ts';
import { OWNER, WORKER, headlessAgent } from './github-run-fixtures.ts';
import { TEST_INTERVALS, type RecordingLogger } from './headless-worker-fixtures.ts';

export const DOCKER_TEXT_CANARY = 'docker-stderr-canary-91c2';
export const MOUNT_CHECK_FAILED =
  'The Docker VM cannot see the workspaces directory, or the agent image is missing. ' +
  'See docs/agent_docs/testing.md (Docker mounts).';

// What the real adapter rejects with, plus docker text it never carries, to prove none leaks.
export const mountCheckFailure = ({ code }: { code: string }): Error =>
  Object.assign(
    new Error(`docker: ${DOCKER_TEXT_CANARY}`, { cause: new Error(DOCKER_TEXT_CANARY) }),
    { code },
  );

// Run outside the harness, whose clean-up expects every worker to resolve. Resolves with what the
// worker rejected with, or null.
export const failingWorker = ({
  db,
  fake,
  proxy,
  logger,
}: {
  db: Knex;
  fake: FakeRunPorts;
  proxy: ModelAccessHost;
  logger: RecordingLogger;
}): Promise<unknown> =>
  runHeadlessWorker({
    db,
    ports: fake.ports,
    agent: headlessAgent(),
    proxy,
    workerId: WORKER,
    owner: OWNER,
    secrets: [],
    signal: new AbortController().signal,
    logger,
    intervals: TEST_INTERVALS,
  }).then(
    () => null,
    (error: unknown) => error,
  );
