import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import {
  agentContainerInput,
  describeIfDocker,
  makeTestDirectory,
  onBridge,
  openTestGate,
  runInAgent,
  type TestGate,
} from './docker-support.ts';

const MANIFEST = JSON.stringify({ name: 'fixture', dependencies: { 'is-number': '7.0.0' } });
const NO_DEPENDENCIES = JSON.stringify({ name: 'fixture', scripts: { test: 'true' } });
// One attempt, so a refused registry fails in seconds instead of after pnpm's back-off.
const STDIN_TIMEOUT_MS = 30_000;
const INSTALL = ['pnpm', 'install', '--config.fetch-retries=0'];

// Without the gate at all: a network that intercepts TLS or blocks the registry (with a redirect to
// its block page) fails this, and no install can pass there.
const registryTrusted = await onBridge(
  `fetch('https://registry.npmjs.org/is-number', { redirect: 'manual' }).then((r) => process.exit(r.ok ? 0 : 1))
     .catch(() => process.exit(1))`,
).then(
  () => true,
  () => false,
);

if (!registryTrusted) {
  console.warn('Install test skipped: a container cannot fetch from the npm registry');
}

describeIfDocker('the agent image with a read-only root', () => {
  let test: TestGate | undefined;
  let workspacePath: string | undefined;

  const install = async ({ hosts }: { hosts: string[] }) => {
    test = await openTestGate({ hosts });
    workspacePath = await makeTestDirectory();
    await writeFile(join(workspacePath, 'package.json'), MANIFEST);

    return runInAgent({ isolation: test.gate.isolation, command: INSTALL, workspacePath });
  };

  afterEach(async () => {
    await test?.close();
    if (workspacePath) await rm(workspacePath, { recursive: true, force: true });
  });

  it('starts claude', async () => {
    test = await openTestGate({ hosts: [] });

    const { exitCode, output } = await runInAgent({
      isolation: test.gate.isolation,
      command: ['claude', '--version'],
    });

    expect(exitCode, output).toBe(0);
  });

  it('hands stdin through the watchdog to the command', async () => {
    const lines: string[] = [];
    const script = 'echo 1 > /tmp/alive; agent-watchdog 30 60 /tmp/alive -- wc -c';

    const { exitCode } = await createRunContainer()({
      ...agentContainerInput({
        isolation: NO_NETWORK_ISOLATION,
        command: ['sh', '-c', script],
        onLine: ({ line }) => lines.push(line.trim()),
      }),
      stdin: 'x'.repeat(200_000),
      timeoutMs: STDIN_TIMEOUT_MS,
    });

    expect(exitCode).toBe(0);
    expect(lines).toContain('200000');
  });

  // Either one asking for the registry would put a host question to the owner on every run.
  it('runs npm and pnpm scripts without asking for a host', async () => {
    test = await openTestGate({ hosts: [] });
    workspacePath = await makeTestDirectory();
    await writeFile(join(workspacePath, 'package.json'), NO_DEPENDENCIES);

    const { exitCode, output } = await runInAgent({
      isolation: test.gate.isolation,
      command: ['sh', '-c', 'npm test && pnpm test'],
      workspacePath,
    });

    expect(exitCode, output).toBe(0);
    expect(test.refused).toEqual([]);
  });

  // Test suites write programs there and run them.
  it('runs a program written to /tmp', async () => {
    test = await openTestGate({ hosts: [] });

    const { exitCode, output } = await runInAgent({
      isolation: test.gate.isolation,
      command: ['sh', '-c', 'cp /bin/true /tmp/t && /tmp/t'],
    });

    expect(exitCode, output).toBe(0);
  });

  it.skipIf(!registryTrusted)('installs a package when the registry is listed', async () => {
    const { exitCode, output } = await install({ hosts: ['registry.npmjs.org'] });

    expect(exitCode, output).toBe(0);
  });

  it('fails to install when the registry is not listed', async () => {
    const { exitCode, output } = await install({ hosts: [] });

    expect(exitCode, output).not.toBe(0);
    expect(test?.refused).toContain('registry.npmjs.org');
  });
});
