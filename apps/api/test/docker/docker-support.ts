import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { describe } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { createGateAdapter } from '../../src/adapters/docker/gate-adapter.ts';
import { createDockerRunner } from '../../src/adapters/docker/network-commands.ts';
import { CONTAINER_NAME_PREFIXES, containerLabels } from '../../src/entities/container-labels.ts';
import type { RunContainerInput } from '../../src/entities/container-runner.ts';
import type { RunGate, RunIsolation } from '../../src/entities/run-isolation.ts';
import { AGENT_IMAGE } from '../../src/entities/run-constants.ts';

export const STUB_MODEL_BODY = 'stub model proxy';

const COMMAND_TIMEOUT_MS = 120_000;
const RUN_ID = 1;
const INSTANCE_ID = randomBytes(6).toString('hex');
const WORKER_ID = 'docker-test';
// Under the workspaces directory: the one path the Docker VM is sure to see.
const TEST_ROOT = join(homedir(), '.agent-factory', 'workspaces', '.docker-tests');

export const docker = async (args: string[]): Promise<string> =>
  (await promisify(execFile)('docker', args, { timeout: COMMAND_TIMEOUT_MS })).stdout.trim();

// A container on docker's default network: what an unisolated one can reach.
export const onBridge = (script: string): Promise<string> =>
  docker([
    ...['run', '--rm', '--add-host', 'host.docker.internal:host-gateway'],
    ...[AGENT_IMAGE, 'node', '-e', script],
  ]);

// Exits 0 when a TCP connection opens, 1 when it is refused or times out.
export const connectScript = ({ host, port }: { host: string; port: number }): string =>
  `const s = require('node:net').connect(${port}, ${JSON.stringify(host)});
   s.on('connect', () => process.exit(0)); s.on('error', () => process.exit(1));
   setTimeout(() => process.exit(1), 5000);`;

const whyNot = async (): Promise<string | null> => {
  const checks = [
    { reason: 'Docker does not answer', run: () => docker(['info']) },
    {
      reason: `image ${AGENT_IMAGE} is missing (pnpm agent:image)`,
      run: () => docker(['image', 'inspect', AGENT_IMAGE]),
    },
    {
      // Without this, "cannot reach the internet" would pass on an offline machine.
      reason: 'a container on the bridge network cannot reach 1.1.1.1:443',
      run: () => onBridge(connectScript({ host: '1.1.1.1', port: 443 })),
    },
  ];

  for (const { reason, run } of checks) {
    const ok = await run().then(
      () => true,
      () => false,
    );

    if (!ok) return reason;
  }

  return null;
};

const unready = await whyNot();

if (unready) console.warn(`Docker tests skipped: ${unready}`);

export const describeIfDocker = describe.skipIf(unready !== null);

export const makeTestDirectory = async (): Promise<string> => {
  await mkdir(TEST_ROOT, { recursive: true });

  return mkdtemp(join(TEST_ROOT, 'run-'));
};

export type TestGate = { gate: RunGate; refused: string[]; close: () => Promise<void> };

// A real gate in front of a stand-in model proxy on the host's loopback.
export const openTestGate = async ({ hosts }: { hosts: string[] }): Promise<TestGate> => {
  const stub = createServer((_request, response) => response.end(STUB_MODEL_BODY));

  stub.listen({ host: '127.0.0.1', port: 0 });
  await once(stub, 'listening');

  const { port } = stub.address() as AddressInfo;
  const hostsRoot = await makeTestDirectory();
  const refused: string[] = [];
  const gate = await createGateAdapter({
    runContainer: createRunContainer(),
    docker: createDockerRunner(),
    instanceId: INSTANCE_ID,
    workerId: WORKER_ID,
    modelUpstream: () => `host.docker.internal:${port}`,
    hostsRoot,
  }).open({
    runId: RUN_ID,
    hosts,
    signal: new AbortController().signal,
    onRefusedHost: ({ host }) => refused.push(host),
  });

  return {
    gate,
    refused,
    close: async () => {
      await gate.close();
      stub.close();
      await rm(hostsRoot, { recursive: true, force: true });
    },
  };
};

export const agentContainerInput = ({
  isolation,
  command,
  workspacePath = null,
  signal = new AbortController().signal,
  onLine = () => undefined,
}: {
  isolation: RunIsolation;
  command: string[];
  workspacePath?: string | null;
  signal?: AbortSignal;
  onLine?: RunContainerInput['onLine'];
}): RunContainerInput => ({
  name: `${CONTAINER_NAME_PREFIXES.check}${randomBytes(6).toString('hex')}`,
  image: AGENT_IMAGE,
  workspacePath,
  labels: containerLabels({ instanceId: INSTANCE_ID, workerId: WORKER_ID, runId: RUN_ID }),
  network: isolation.network,
  env: isolation.env,
  command,
  timeoutMs: COMMAND_TIMEOUT_MS,
  signal,
  onLine,
});

// Runs a command the way an agent or check container runs: same image, flags and isolation.
export const runInAgent = async (
  input: Parameters<typeof agentContainerInput>[0],
): Promise<{ exitCode: number | null; output: string }> => {
  const lines: string[] = [];
  const { exitCode } = await createRunContainer()(
    agentContainerInput({ ...input, onLine: ({ line }) => lines.push(line) }),
  );

  return { exitCode, output: lines.join('\n') };
};
