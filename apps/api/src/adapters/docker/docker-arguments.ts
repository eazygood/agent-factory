import { isAbsolute } from 'node:path';

import type { ContainerMount, RunContainerInput } from '../../entities/container-runner.ts';
import { NO_NETWORK_ISOLATION } from '../../entities/run-isolation.ts';
import { HARDENING_ARGUMENTS } from './docker-hardening.ts';

const CONTAINER_USER = '1000:1000';
const CONTAINER_WORKSPACE = '/workspace';
const NO_NETWORK = NO_NETWORK_ISOLATION.network;

// A line break or NUL would end an argument early.
const CONTROL_CHARACTER = /[\r\n\0]/;
// The names docker itself accepts; one that starts with "-" would read as a flag to docker kill.
// A label key has to be one too: "=" or a space in it would shift the value.
const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
// No "=": a name like KEY=value would put the value into argv.
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const isValidContainerName = ({ name }: { name: string }): boolean => DOCKER_NAME.test(name);

type SafetyInput = Pick<
  RunContainerInput,
  'name' | 'workspacePath' | 'env' | 'mounts' | 'labels' | 'network' | 'extraNetworks'
>;

// ":" would add a second mount option.
const isSafeMountPath = ({ path }: { path: string }): boolean =>
  isAbsolute(path) && !path.includes(':') && !CONTROL_CHARACTER.test(path);

const assertSafeMounts = ({ mounts = [] }: Pick<RunContainerInput, 'mounts'>): void => {
  const paths = mounts.flatMap(({ hostPath, containerPath }) => [hostPath, containerPath]);

  if (!paths.every((path) => isSafeMountPath({ path }))) {
    throw new Error('A mount path must be absolute, with no ":" and no line break');
  }
};

// Neither the key nor the value is quoted: a caller could have swapped something into them.
const assertSafeLabels = ({ labels }: Pick<RunContainerInput, 'labels'>): void => {
  if (!Object.keys(labels).every((key) => DOCKER_NAME.test(key))) {
    throw new Error('A label key is not a plain name');
  }

  if (Object.values(labels).some((value) => CONTROL_CHARACTER.test(value))) {
    throw new Error('A label value must not contain a line break');
  }
};

// Same rule as a container name: one that starts with "-" would read as a flag.
const assertSafeNetworks = ({
  network,
  extraNetworks = [],
}: Pick<RunContainerInput, 'network' | 'extraNetworks'>): void => {
  if (![network, ...extraNetworks].every((name) => DOCKER_NAME.test(name))) {
    throw new Error('A network name is not a plain docker name');
  }
};

export const assertSafe = (input: SafetyInput): void => {
  const { name, workspacePath, env } = input;

  if (!isValidContainerName({ name })) {
    throw new Error('The container name is not a valid docker container name');
  }

  if (workspacePath !== null && !isSafeMountPath({ path: workspacePath })) {
    throw new Error('The workspace path must be absolute, with no ":" and no line break');
  }

  // The offending name is not quoted: a caller could have swapped a value into it.
  if (!Object.keys(env).every((envName) => ENV_NAME.test(envName))) {
    throw new Error('An environment variable name is not a plain identifier');
  }

  assertSafeMounts(input);
  assertSafeLabels(input);
  assertSafeNetworks(input);
};

// Shared by the agent's run and the mount check, so the check mounts exactly what the agent does.
const mountArguments = ({ hostPath, containerPath }: ContainerMount): string[] => [
  '-v',
  `${hostPath}:${containerPath}:ro`,
];

const labelArguments = ({ labels }: Pick<RunContainerInput, 'labels'>): string[] =>
  Object.entries(labels).flatMap(([key, value]) => ['--label', `${key}=${value}`]);

const networkArguments = ({
  network,
  extraNetworks = [],
}: Pick<RunContainerInput, 'network' | 'extraNetworks'>): string[] =>
  [network, ...extraNetworks].flatMap((name) => ['--network', name]);

const workspaceMountArguments = ({
  workspacePath,
}: Pick<RunContainerInput, 'workspacePath'>): string[] =>
  workspacePath === null ? [] : ['-v', `${workspacePath}:${CONTAINER_WORKSPACE}`];

const workingDirectoryArguments = ({
  workspacePath,
}: Pick<RunContainerInput, 'workspacePath'>): string[] =>
  workspacePath === null ? [] : ['-w', CONTAINER_WORKSPACE];

export const runArguments = ({
  name,
  image,
  workspacePath,
  env,
  command,
  mounts = [],
  labels,
  network,
  extraNetworks = [],
  addHosts = [],
  stdin,
}: Pick<
  RunContainerInput,
  | 'name'
  | 'image'
  | 'workspacePath'
  | 'env'
  | 'command'
  | 'mounts'
  | 'labels'
  | 'network'
  | 'extraNetworks'
  | 'addHosts'
  | 'stdin'
>): string[] => [
  'run',
  '--rm',
  ...(stdin === undefined ? [] : ['--interactive']),
  '--name',
  name,
  ...labelArguments({ labels }),
  '--user',
  CONTAINER_USER,
  ...HARDENING_ARGUMENTS,
  ...networkArguments({ network, extraNetworks }),
  ...workspaceMountArguments({ workspacePath }),
  ...mounts.flatMap((mount) => mountArguments(mount)),
  ...addHosts.flatMap((host) => ['--add-host', host]),
  ...workingDirectoryArguments({ workspacePath }),
  // Name only: docker reads the value from its own environment, which is where it is passed.
  ...Object.keys(env).flatMap((envName) => ['--env', envName]),
  image,
  ...command,
];

export type MountCheckInput = Pick<RunContainerInput, 'name' | 'image' | 'labels'> & {
  mount: ContainerMount;
  // The file `test -s` looks for, as a path inside the container.
  target: string;
};

export const assertSafeMountCheck = ({ name, labels, mount }: MountCheckInput): void =>
  assertSafe({
    name,
    labels,
    mounts: [mount],
    workspacePath: mount.hostPath,
    env: {},
    network: NO_NETWORK,
  });

// No network and no pull: the check needs neither, and a missing image must fail, not download.
// The entrypoint is replaced, so nothing in the image runs but `test`, as the agent's own user.
export const mountCheckArguments = ({
  name,
  image,
  labels,
  mount,
  target,
}: MountCheckInput): string[] => [
  'run',
  '--rm',
  '--pull',
  'never',
  '--name',
  name,
  ...labelArguments({ labels }),
  '--user',
  CONTAINER_USER,
  '--network',
  NO_NETWORK,
  ...mountArguments(mount),
  '--entrypoint',
  'test',
  image,
  '-s',
  target,
];
