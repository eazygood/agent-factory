import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CONTAINER_NAME_PREFIXES, containerLabels } from '../../entities/container-labels.ts';
import type { RunContainer } from '../../entities/container-runner.ts';
import {
  GATE_CONNECT_PORT,
  GATE_HOSTS_FILE_ENV,
  GATE_MODEL_PORT,
  GATE_MODEL_UPSTREAM_ENV,
  GATE_READY_LINE,
  isPlainDnsName,
  parseRefusalLine,
} from '../../entities/gate-protocol.ts';
import { AGENT_IMAGE } from '../../entities/run-constants.ts';
import type { GatePort } from '../../entities/run-isolation.ts';
import { createNetwork, removeNetwork, type DockerRunner } from './network-commands.ts';

const GATE_SCRIPT = '/opt/gate/gate/gate-main.ts';
const GATE_DIRECTORY = '/run/gate';
const HOSTS_FILE = 'hosts';
const NAME_RANDOM_BYTES = 4;
const READY_TIMEOUT_MS = 30_000;
// Longer than any run: the gate is stopped by `close`, and this only bounds a forgotten one.
const GATE_LIFETIME_MS = 6 * 60 * 60 * 1000;
// The gate runs as uid 1000 and only reads; the worker's user alone writes.
const DIRECTORY_MODE = 0o755;
const FILE_MODE = 0o644;
const GATE_FAILED = 'The gate could not be started';

// Renamed into place, so the gate never reads a half-written list.
const writeHosts = async ({ directory, hosts }: { directory: string; hosts: string[] }) => {
  const temporary = join(directory, `${HOSTS_FILE}.tmp`);
  const lines = hosts.filter((name) => isPlainDnsName({ name })).map((name) => `${name}\n`);

  await writeFile(temporary, lines.join(''));
  await chmod(temporary, FILE_MODE);
  await rename(temporary, join(directory, HOSTS_FILE));
};

const gateEnv = ({ name }: { name: string }): Record<string, string> => {
  const proxy = `http://${name}:${GATE_CONNECT_PORT}`;

  return {
    ANTHROPIC_BASE_URL: `http://${name}:${GATE_MODEL_PORT}`,
    HTTPS_PROXY: proxy,
    https_proxy: proxy,
    npm_config_https_proxy: proxy,
    NO_PROXY: name,
  };
};

// One internal network, an uplink and one gate container per run: the only way out for that run.
export const createGateAdapter = ({
  runContainer,
  docker,
  instanceId,
  workerId,
  modelUpstream,
  hostsRoot,
  readyTimeoutMs = READY_TIMEOUT_MS,
}: {
  runContainer: RunContainer;
  docker: DockerRunner;
  instanceId: string;
  workerId: string;
  // A function: the proxy has no port until the worker has started it.
  modelUpstream: () => string;
  hostsRoot: string;
  readyTimeoutMs?: number;
}): GatePort => ({
  open: async ({ runId, hosts, signal, onRefusedHost }) => {
    const suffix = `${runId}-${randomBytes(NAME_RANDOM_BYTES).toString('hex')}`;
    const name = `${CONTAINER_NAME_PREFIXES.gate}${suffix}`;
    const network = `${CONTAINER_NAME_PREFIXES.network}${suffix}`;
    // Docker refuses `bridge` beside another network on one run, so the gate gets its own.
    const uplink = `${network}-up`;
    const directory = join(hostsRoot, randomUUID());
    const labels = containerLabels({ instanceId, workerId, runId });
    const stop = new AbortController();
    let refused = 0;
    let alive = true;
    let exited: Promise<unknown> = Promise.resolve();
    let closing: Promise<void> | undefined;

    // A leftover network or directory is the janitor's to remove, so a failure here is not the run's.
    const cleanUp = async (): Promise<void> => {
      stop.abort();
      await exited;
      for (const each of [network, uplink]) {
        await removeNetwork({ docker, name: each }).catch(() => undefined);
      }
      await rm(directory, { recursive: true, force: true });
    };
    const close = (): Promise<void> => (closing ??= cleanUp());

    const start = async (): Promise<void> => {
      await mkdir(directory, { recursive: true });
      await chmod(directory, DIRECTORY_MODE);
      await writeHosts({ directory, hosts });
      await createNetwork({ docker, name: network, labels, internal: true });
      await createNetwork({ docker, name: uplink, labels, internal: false });

      const upstream = modelUpstream();
      let ready = (): void => undefined;
      const readied = new Promise<boolean>((resolve) => {
        ready = () => resolve(true);
      });

      exited = runContainer({
        name,
        image: AGENT_IMAGE,
        workspacePath: null,
        mounts: [{ hostPath: directory, containerPath: GATE_DIRECTORY, readOnly: true }],
        labels,
        network,
        extraNetworks: [uplink],
        addHosts: ['host.docker.internal:host-gateway'],
        env: {
          [GATE_MODEL_UPSTREAM_ENV]: upstream,
          [GATE_HOSTS_FILE_ENV]: `${GATE_DIRECTORY}/${HOSTS_FILE}`,
        },
        command: ['node', GATE_SCRIPT],
        timeoutMs: GATE_LIFETIME_MS,
        signal: AbortSignal.any([signal, stop.signal]),
        onLine: ({ stream, line }) => {
          if (stream !== 'stdout') return;
          if (line === GATE_READY_LINE) return ready();

          const host = parseRefusalLine({ line });

          if (host === null) return;
          refused += 1;
          onRefusedHost({ host });
        },
      })
        .catch(() => undefined)
        .finally(() => {
          alive = false;
        });

      let timer: NodeJS.Timeout | undefined;
      const isReady = await Promise.race([
        readied,
        exited.then(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), readyTimeoutMs);
        }),
      ]);

      clearTimeout(timer);
      if (!isReady) throw new Error(GATE_FAILED);
    };

    try {
      await start();
    } catch {
      await close();
      throw new Error(GATE_FAILED);
    }

    return {
      isolation: { network, env: gateEnv({ name }) },
      isAlive: () => Promise.resolve(alive),
      setHosts: ({ hosts: next }) => writeHosts({ directory, hosts: next }),
      refusedCount: () => refused,
      close,
    };
  },
});
