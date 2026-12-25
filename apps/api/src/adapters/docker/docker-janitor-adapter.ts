import {
  INSTANCE_ID_PATTERN,
  LABEL_INSTANCE,
  LABEL_RUN_ID,
  LABEL_WORKER_ID,
  WORKER_ID_PATTERN,
  hasManagedNamePrefix,
} from '../../entities/container-labels.ts';
import type { ContainerJanitorPort, ManagedContainer } from '../../entities/run-ports.ts';
import type { Logger } from '../../types.ts';
import { isValidContainerName } from './docker-arguments.ts';
import { createDockerRunner } from './network-commands.ts';

const FIELD_SEPARATOR = '|';
const FIELD_COUNT = 3;
const RUN_ID_PATTERN = /^\d+$/;
const UNMANAGED_NAME_CODE = 'UNMANAGED_CONTAINER_NAME';
const UNMANAGED_NAME_MESSAGE = 'Refused to remove a container the worker did not name';

const listFormat = ({ nameField }: { nameField: string }): string =>
  [nameField, `{{.Label "${LABEL_RUN_ID}"}}`, `{{.Label "${LABEL_WORKER_ID}"}}`].join(
    FIELD_SEPARATOR,
  );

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

  const run = createDockerRunner({ dockerBinary });
  const filter = ['--filter', `label=${LABEL_INSTANCE}=${instanceId}`, '--format'];

  const list = async ({ args }: { args: string[] }): Promise<ManagedContainer[]> => {
    const output = await run({ args });

    return output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => parseLine({ line }));
  };

  const removeNamed = async ({ command, names }: { command: string[]; names: string[] }) => {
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

    await run({ args: [...command, ...valid] });
  };

  return {
    listManaged: () =>
      list({ args: ['ps', '-a', ...filter, listFormat({ nameField: '{{.Names}}' })] }),
    remove: ({ names }) => removeNamed({ command: ['rm', '-f'], names }),
    listManagedNetworks: () =>
      list({ args: ['network', 'ls', ...filter, listFormat({ nameField: '{{.Name}}' })] }),
    removeNetworks: ({ names }) => removeNamed({ command: ['network', 'rm'], names }),
  };
};
