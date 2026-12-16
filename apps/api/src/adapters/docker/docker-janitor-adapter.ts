import { execFile } from 'node:child_process';

import {
  INSTANCE_ID_PATTERN,
  LABEL_INSTANCE,
  LABEL_RUN_ID,
  LABEL_WORKER_ID,
  WORKER_ID_PATTERN,
  hasManagedNamePrefix,
} from '../../entities/container-labels.ts';
import { errorCodeOf } from '../../entities/error-code.ts';
import type { ContainerJanitorPort, ManagedContainer } from '../../entities/run-ports.ts';
import type { Logger } from '../../types.ts';
import { isValidContainerName } from './docker-arguments.ts';

const DOCKER_TIMEOUT_MS = 30_000;
const FIELD_SEPARATOR = '|';
const FIELD_COUNT = 3;
const RUN_ID_PATTERN = /^\d+$/;
const TIMED_OUT_CODE = 'ETIMEDOUT';
const UNMANAGED_NAME_CODE = 'UNMANAGED_CONTAINER_NAME';
const UNMANAGED_NAME_MESSAGE = 'Refused to remove a container the worker did not name';

const LIST_FORMAT = [
  '{{.Names}}',
  `{{.Label "${LABEL_RUN_ID}"}}`,
  `{{.Label "${LABEL_WORKER_ID}"}}`,
].join(FIELD_SEPARATOR);

type Run = (input: { args: string[] }) => Promise<string>;

// Callback form on purpose: the failure is rebuilt below, because docker's own error text carries
// the command line, the container names and stderr.
const dockerRunner =
  ({ dockerBinary }: { dockerBinary: string }): Run =>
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

const parseRunId = ({ text }: { text: string }): number | null => {
  const runId = RUN_ID_PATTERN.test(text) ? Number(text) : Number.NaN;

  return Number.isSafeInteger(runId) ? runId : null;
};

// A line that does not split into exactly three fields keeps its name, so it can still be
// removed, but claims no run and no worker.
const parseLine = ({ line }: { line: string }): ManagedContainer => {
  const fields = line.split(FIELD_SEPARATOR);
  const [name = '', runIdText = '', workerIdText = ''] = fields;

  if (fields.length !== FIELD_COUNT) {
    return { name, runId: null, workerId: null };
  }

  return {
    name,
    runId: parseRunId({ text: runIdText }),
    workerId: WORKER_ID_PATTERN.test(workerIdText) ? workerIdText : null,
  };
};

// Every call is filtered by this instance's label, so another instance's containers, and any
// container nobody labelled, can neither be listed nor removed.
export const createDockerJanitor = ({
  instanceId,
  dockerBinary = 'docker',
  logger,
}: {
  instanceId: string;
  dockerBinary?: string;
  logger: Logger;
}): ContainerJanitorPort => {
  if (!INSTANCE_ID_PATTERN.test(instanceId)) {
    throw new Error('The instance id must be 12 lowercase hex characters');
  }

  const run = dockerRunner({ dockerBinary });
  const listArguments = [
    'ps',
    '-a',
    '--filter',
    `label=${LABEL_INSTANCE}=${instanceId}`,
    '--format',
    LIST_FORMAT,
  ];

  return {
    listManaged: async () => {
      const output = await run({ args: listArguments });

      return output
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => parseLine({ line }));
    },
    remove: async ({ names }) => {
      const valid = names.filter((name) => isValidContainerName({ name }));
      const skipped = names.length - valid.length;

      if (skipped > 0) {
        logger.warn({ skipped }, 'skipped container names that are not docker names');
      }

      if (valid.length === 0) {
        return;
      }

      // Refused whole: a name the worker never gives means the labels are wrong, so nothing listed
      // with them is trusted. The name stays out of the message.
      if (!valid.every((name) => hasManagedNamePrefix({ name }))) {
        throw Object.assign(new Error(UNMANAGED_NAME_MESSAGE), { code: UNMANAGED_NAME_CODE });
      }

      await run({ args: ['rm', '-f', ...valid] });
    },
  };
};
