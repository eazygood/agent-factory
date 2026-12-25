import { execFile } from 'node:child_process';

import { errorCodeOf } from '../../entities/error-code.ts';

const DOCKER_TIMEOUT_MS = 30_000;
const TIMED_OUT_CODE = 'ETIMEDOUT';

export type DockerRunner = (input: { args: string[] }) => Promise<string>;

// Callback form on purpose: the failure is rebuilt below, because docker's own error text carries
// the command line, the container names and stderr.
export const createDockerRunner =
  ({ dockerBinary = 'docker' }: { dockerBinary?: string } = {}): DockerRunner =>
  ({ args }) =>
    new Promise((resolve, reject) => {
      execFile(dockerBinary, args, { timeout: DOCKER_TIMEOUT_MS }, (error, stdout) => {
        if (!error) {
          resolve(stdout);
          return;
        }

        const code = error.killed ? TIMED_OUT_CODE : errorCodeOf({ error });

        reject(Object.assign(new Error('docker could not be run'), { code }));
      });
    });

// `--internal`: the network has no route out, so a container on it alone reaches only its peers.
// Without it, the network is the gate's way out.
// `--internal` still leaves the Docker host on the network's gateway address; isolated mode removes
// it. Docker Engine 28 or later.
const INTERNAL_NETWORK_ARGUMENTS = [
  '--internal',
  ...['ipv4', 'ipv6'].flatMap((family) => [
    '-o',
    `com.docker.network.bridge.gateway_mode_${family}=isolated`,
  ]),
];

export const createNetwork = async ({
  docker,
  name,
  labels,
  internal,
}: {
  docker: DockerRunner;
  name: string;
  labels: Record<string, string>;
  internal: boolean;
}): Promise<void> => {
  const labelArguments = Object.entries(labels).flatMap(([key, value]) => [
    '--label',
    `${key}=${value}`,
  ]);

  const scope = internal ? INTERNAL_NETWORK_ARGUMENTS : [];

  await docker({ args: ['network', 'create', ...scope, ...labelArguments, name] });
};

export const removeNetwork = async ({
  docker,
  name,
}: {
  docker: DockerRunner;
  name: string;
}): Promise<void> => {
  await docker({ args: ['network', 'rm', name] });
};
