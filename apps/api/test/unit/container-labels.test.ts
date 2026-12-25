import { describe, expect, it } from 'vitest';

import { assertSafe, runArguments } from '../../src/adapters/docker/docker-arguments.ts';
import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import {
  CONTAINER_NAME_PREFIXES,
  containerLabels,
  hasManagedNamePrefix,
} from '../../src/entities/container-labels.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import {
  CONTAINER_OWNER,
  WORKSPACE_PATH,
  containerInput,
  labelsOf,
} from '../support/container-fixtures.ts';
import { fakeRunContainer } from '../support/fake-run-container.ts';
import { RUN_ID, runAgent } from '../support/headless-agent-fixtures.ts';
import { exportInput } from '../support/sandbox-fixtures.ts';

const CHECK_RUN_ID = 31;
const EXPORT_RUN_ID = 32;
const CHECK_TIMEOUT_MS = 1_000;

describe('containerLabels', () => {
  it('lets the janitor remove a gate and its network by name', () => {
    expect(hasManagedNamePrefix({ name: `${CONTAINER_NAME_PREFIXES.gate}7-ab` })).toBe(true);
    expect(CONTAINER_NAME_PREFIXES.network).toBe('agent-factory-net-');
  });

  it('builds the four labels, with the run id as text', () => {
    expect(containerLabels({ ...CONTAINER_OWNER, runId: 7 })).toEqual({
      'agent-factory.managed': '1',
      'agent-factory.instance': CONTAINER_OWNER.instanceId,
      'agent-factory.run-id': '7',
      'agent-factory.worker-id': CONTAINER_OWNER.workerId,
    });
  });

  it('passes the docker adapter checks, so every label reaches docker run as --label', () => {
    const labels = containerLabels({ ...CONTAINER_OWNER, runId: 7 });
    const { input } = containerInput({ labels });

    expect(() => assertSafe(input)).not.toThrow();
    expect(runArguments(input).join(' ')).toContain(
      '--label agent-factory.run-id=7 --label agent-factory.worker-id=worker-test',
    );
  });
});

describe('the labels on every container the worker starts', () => {
  it('labels the agent container with the run it works', async () => {
    const { runContainer } = await runAgent({ container: {} });

    expect(runContainer.mock.calls[0]?.[0].labels).toEqual(labelsOf({ runId: RUN_ID }));
  });

  it('labels a check container and a patch export container with the run of their input', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const sandbox = createSandbox({ runContainer, ...CONTAINER_OWNER });
    const signal = new AbortController().signal;

    await sandbox.runCheck({
      runId: CHECK_RUN_ID,
      checkoutPath: WORKSPACE_PATH,
      command: 'pnpm test',
      timeoutMs: CHECK_TIMEOUT_MS,
      isolation: NO_NETWORK_ISOLATION,
      signal,
      writeLog: () => undefined,
    });
    await sandbox.exportPatch(exportInput({ runId: EXPORT_RUN_ID }));

    expect(inputs.map(({ labels }) => labels)).toEqual([
      labelsOf({ runId: CHECK_RUN_ID }),
      labelsOf({ runId: EXPORT_RUN_ID }),
    ]);
  });
});
