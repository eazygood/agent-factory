import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { CONTAINER_NAME_PREFIXES, mountCheckLabels } from '../../entities/container-labels.ts';
import { errorCodeOf } from '../../entities/error-code.ts';
import { AGENT_CONTROL_MOUNT, AGENT_IMAGE } from '../../entities/run-constants.ts';
import type { MountCheckPort } from '../../entities/run-ports.ts';
import {
  assertSafeMountCheck,
  mountCheckArguments,
  type MountCheckInput,
} from './docker-arguments.ts';

// Generous: the first container after the VM boots can take a while to start.
const MOUNT_CHECK_TIMEOUT_MS = 60_000;
const DOCKER_KILL_TIMEOUT_MS = 10_000;
const TOKEN_BYTES = 8;
const DIRECTORY_PREFIX = 'mount-check-';
const SENTINEL_PREFIX = 'sentinel-';
// The modes the run's control directory and alive file get, so the container's user, which is not
// the worker's, reads the sentinel exactly as the watchdog reads the counter.
const WORKSPACES_DIRECTORY_MODE = 0o700;
const DIRECTORY_MODE = 0o755;
const SENTINEL_MODE = 0o644;
// What `test -s` exits with when the file is missing or empty.
const TEST_FALSE_EXIT_CODE = 1;
const SENTINEL_NOT_VISIBLE = 'SENTINEL_NOT_VISIBLE';
const TIMED_OUT_CODE = 'ETIMEDOUT';

const codeOf = ({ error }: { error: Error & { killed?: boolean; code?: unknown } }): string => {
  if (error.killed === true) {
    return TIMED_OUT_CODE;
  }

  return error.code === TEST_FALSE_EXIT_CODE ? SENTINEL_NOT_VISIBLE : errorCodeOf({ error });
};

// Callback form on purpose: the failure is rebuilt, because docker's own error text carries the
// command line, the host path and stderr. A timeout kills the CLI, and then the container too.
const runDocker = ({
  dockerBinary,
  timeoutMs,
  input,
}: {
  dockerBinary: string;
  timeoutMs: number;
  input: MountCheckInput;
}): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(dockerBinary, mountCheckArguments(input), { timeout: timeoutMs }, (error) => {
      if (!error) {
        resolve();
        return;
      }

      if (error.killed) {
        execFile(dockerBinary, ['kill', input.name], { timeout: DOCKER_KILL_TIMEOUT_MS }, () => {
          return undefined;
        });
      }

      reject(Object.assign(new Error('The mount check failed'), { code: codeOf({ error }) }));
    });
  });

// One throwaway container per call. The sentinel sits in a directory of its own beside the runs'
// directories, so the retention sweep never sees it, and it is removed whatever happened.
export const createMountCheck = ({
  workspacesDir,
  instanceId,
  workerId,
  image = AGENT_IMAGE,
  dockerBinary = 'docker',
  timeoutMs = MOUNT_CHECK_TIMEOUT_MS,
}: {
  workspacesDir: string;
  instanceId: string;
  workerId: string;
  image?: string;
  dockerBinary?: string;
  timeoutMs?: number;
}): MountCheckPort => ({
  check: async () => {
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    const hostPath = join(workspacesDir, `${DIRECTORY_PREFIX}${token}`);
    const sentinel = `${SENTINEL_PREFIX}${token}`;
    const input: MountCheckInput = {
      name: `${CONTAINER_NAME_PREFIXES.mountCheck}${token}`,
      image,
      labels: mountCheckLabels({ instanceId, workerId }),
      mount: { hostPath, containerPath: AGENT_CONTROL_MOUNT, readOnly: true },
      target: `${AGENT_CONTROL_MOUNT}/${sentinel}`,
    };

    assertSafeMountCheck(input);

    try {
      await mkdir(workspacesDir, { recursive: true, mode: WORKSPACES_DIRECTORY_MODE });
      await mkdir(hostPath, { mode: DIRECTORY_MODE });
      // mkdir's and writeFile's modes are cut by the umask; these must be exact.
      await chmod(hostPath, DIRECTORY_MODE);
      await writeFile(join(hostPath, sentinel), `${token}\n`);
      await chmod(join(hostPath, sentinel), SENTINEL_MODE);
      await runDocker({ dockerBinary, timeoutMs, input });
    } finally {
      await rm(hostPath, { recursive: true, force: true });
    }
  },
});
