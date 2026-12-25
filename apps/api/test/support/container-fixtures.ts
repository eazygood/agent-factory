import type { ContainerLine, RunContainerInput } from '../../src/entities/container-runner.ts';

export const CONTAINER_NAME = 'agent-factory-test-1';
export const CONTAINER_IMAGE = 'agent-factory-test-image:1';
export const WORKSPACE_PATH = '/tmp/agent-factory-test-workspace';
export const CONTAINER_NETWORK = 'agent-factory-test-network';
const GENEROUS_TIMEOUT_MS = 30_000;

// What the runtime hands the adapters that start containers, so every test labels them the same way.
export const CONTAINER_OWNER = { instanceId: '0123456789ab', workerId: 'worker-test' };

export const labelsOf = ({ runId }: { runId: number }): Record<string, string> => ({
  'agent-factory.managed': '1',
  'agent-factory.instance': CONTAINER_OWNER.instanceId,
  'agent-factory.run-id': String(runId),
  'agent-factory.worker-id': CONTAINER_OWNER.workerId,
});

// The lines are collected as the adapter delivers them, so a test can read them after the run.
export const containerInput = (overrides: Partial<RunContainerInput> = {}) => {
  const lines: ContainerLine[] = [];
  const input: RunContainerInput = {
    name: CONTAINER_NAME,
    image: CONTAINER_IMAGE,
    workspacePath: WORKSPACE_PATH,
    labels: {},
    network: CONTAINER_NETWORK,
    env: {},
    command: ['claude', '-p', 'hello'],
    timeoutMs: GENEROUS_TIMEOUT_MS,
    signal: new AbortController().signal,
    onLine: (line) => {
      lines.push(line);
    },
    ...overrides,
  };

  return { input, lines };
};
