import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { createGateAdapter } from '../../src/adapters/docker/gate-adapter.ts';
import { createDockerRunner } from '../../src/adapters/docker/network-commands.ts';
import type { RunGate } from '../../src/entities/run-isolation.ts';
import { CONTAINER_OWNER, labelsOf } from '../support/container-fixtures.ts';
import { useFakeDocker, type FakeDockerConfig } from '../support/fake-docker.ts';

const RUN_ID = 12;
const UPSTREAM = 'host.docker.internal:5555';
const READY = { text: 'GATE_READY\n' };
const recordEnv = ['GATE_MODEL_UPSTREAM', 'GATE_HOSTS_FILE'];
const RUNNING: FakeDockerConfig = { output: [READY], hang: true, recordEnv };

describe('createGateAdapter', () => {
  const docker = useFakeDocker();
  let root = '';
  const opened: RunGate[] = [];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'gate-root-'));
  });

  afterEach(async () => {
    for (const gate of opened.splice(0)) await gate.close();
    await rm(root, { recursive: true, force: true });
  });

  const open = async ({
    config = RUNNING,
    hosts = ['registry.npmjs.org'],
    onRefusedHost = () => undefined,
    readyTimeoutMs,
  }: {
    config?: FakeDockerConfig;
    hosts?: string[];
    onRefusedHost?: (input: { host: string }) => void;
    readyTimeoutMs?: number;
  } = {}): Promise<RunGate> => {
    await docker.configure({ config });
    const adapter = createGateAdapter({
      runContainer: createRunContainer({ dockerBinary: docker.binary() }),
      docker: createDockerRunner({ dockerBinary: docker.binary() }),
      ...CONTAINER_OWNER,
      modelUpstream: () => UPSTREAM,
      hostsRoot: root,
      ...(readyTimeoutMs ? { readyTimeoutMs } : {}),
    });
    const gate = await adapter.open({
      runId: RUN_ID,
      hosts,
      signal: new AbortController().signal,
      onRefusedHost,
    });

    opened.push(gate);
    return gate;
  };

  const hostsDirectories = () => readdir(root);
  const hostsText = async () => {
    const [directory = ''] = await hostsDirectories();
    return readFile(join(root, directory, 'hosts'), 'utf8');
  };
  const callsOf = async (command: string) =>
    (await docker.calls()).filter((call) => call.command === command);
  const removedNetworks = async () =>
    (await callsOf('network')).filter((call) => call.args[0] === 'rm').map((call) => call.args[1]);

  it('creates a labelled internal network, an uplink beside it, then starts the gate on both', async () => {
    const { isolation } = await open();
    const [create, createUplink, run] = await docker.calls();
    const network = isolation.network;
    const uplink = `${network}-up`;

    expect(network).toMatch(/^agent-factory-net-12-[0-9a-f]+$/);
    expect(create?.args.join(' ')).toMatch(/^create --internal .*ipv4=isolated .*ipv6=isolated/);
    expect(create?.args.at(-1)).toBe(network);
    expect(createUplink?.args.at(-1)).toBe(uplink);
    expect(createUplink?.args).not.toContain('--internal');
    for (const [key, value] of Object.entries(labelsOf({ runId: RUN_ID }))) {
      expect(create?.args).toContain(`${key}=${value}`);
      expect(run?.args).toContain(`${key}=${value}`);
    }

    const line = run?.args.join(' ') ?? '';

    expect(line).toContain(`--network ${network} --network ${uplink}`);
    expect(line).toContain('--add-host host.docker.internal:host-gateway');
    expect(line).toMatch(new RegExp(`-v ${root}/[^ ]+:/run/gate:ro`));
    expect(line).not.toContain('/workspace');
    expect(line).toMatch(/--name agent-factory-gate-12-[0-9a-f]+ /);
    expect(line).toContain('node /opt/gate/gate/gate-main.ts');
    expect(run?.env).toEqual({
      GATE_MODEL_UPSTREAM: UPSTREAM,
      GATE_HOSTS_FILE: '/run/gate/hosts',
    });
  });

  it('points the containers behind it at the gate by name', async () => {
    const { isolation } = await open();
    const name = (await callsOf('run'))[0]?.args[2];

    expect(isolation.env).toEqual({
      ANTHROPIC_BASE_URL: `http://${name}:8080`,
      HTTPS_PROXY: `http://${name}:3128`,
      https_proxy: `http://${name}:3128`,
      npm_config_https_proxy: `http://${name}:3128`,
      NO_PROXY: name,
    });
  });

  it('rejects with fixed text and removes the networks when the gate exits before it is ready', async () => {
    await expect(open({ config: { exitCode: 1 } })).rejects.toThrow(
      /^The gate could not be started$/,
    );

    expect(await removedNetworks()).toHaveLength(2);
    expect(await hostsDirectories()).toEqual([]);
  });

  it('gives up on a gate that never says it is ready', async () => {
    await expect(open({ config: { hang: true }, readyTimeoutMs: 100 })).rejects.toThrow(
      'The gate could not be started',
    );

    expect(await removedNetworks()).toHaveLength(2);
  });

  it('starts no gate when the network cannot be created', async () => {
    await expect(open({ config: { networkExitCode: 1 } })).rejects.toThrow(
      'The gate could not be started',
    );

    expect(await callsOf('run')).toEqual([]);
    expect(await hostsDirectories()).toEqual([]);
  });

  it('reports and counts plain host names only', async () => {
    const onRefusedHost = vi.fn();
    const long = 'a.'.repeat(150);
    const gate = await open({
      onRefusedHost,
      config: {
        ...RUNNING,
        output: [
          READY,
          { text: 'GATE_REFUSED a b\n' },
          { text: `GATE_REFUSED ${long}com\n` },
          { text: 'GATE_REFUSED bad\u0007.com\n' },
          { text: 'GATE_REFUSED example.com\n' },
        ],
      },
    });

    await vi.waitFor(() => expect(onRefusedHost).toHaveBeenCalled());

    expect(onRefusedHost.mock.calls).toEqual([[{ host: 'example.com' }]]);
    expect(gate.refusedCount()).toBe(1);
  });

  it('writes the allowed hosts one per line and replaces them', async () => {
    const gate = await open({ hosts: ['a.example', 'b.example'] });

    expect(await hostsText()).toBe('a.example\nb.example\n');

    await gate.setHosts({ hosts: ['c.example', 'two\nlines.example'] });

    expect(await hostsText()).toBe('c.example\n');
  });

  it('close stops the gate, removes both networks and the hosts directory, and can be repeated', async () => {
    const gate = await open();

    await gate.close();
    await gate.close();

    expect(await docker.killedContainer()).toMatch(/^agent-factory-gate-/);
    expect(await removedNetworks()).toEqual([
      gate.isolation.network,
      `${gate.isolation.network}-up`,
    ]);
    expect(await hostsDirectories()).toEqual([]);
  });

  it('is not alive once the gate container has exited', async () => {
    const gate = await open();

    expect(await gate.isAlive()).toBe(true);

    await writeFile(join(docker.directory(), 'killed'), 'by itself');

    await vi.waitFor(async () => expect(await gate.isAlive()).toBe(false));
  });
});
