import { randomBytes } from 'node:crypto';

import { WORKER_ID_PATTERN } from '../entities/container-labels.ts';

const WORKER_ID_RANDOM_BYTES = 4;
const WORKER_ID_MAX_LENGTH = 64;
const WORKER_ID_DEFAULT_PREFIX = 'worker';

// A configured id is only a prefix: the random suffix keeps two processes from ever sharing an id.
export const workerIdOf = ({ prefix }: { prefix: string | null }): string => {
  const suffix = randomBytes(WORKER_ID_RANDOM_BYTES).toString('hex');
  const workerId = `${prefix ?? WORKER_ID_DEFAULT_PREFIX}-${suffix}`;

  if (workerId.length > WORKER_ID_MAX_LENGTH || !WORKER_ID_PATTERN.test(workerId)) {
    const maxPrefix = WORKER_ID_MAX_LENGTH - suffix.length - 1;

    throw new Error(`WORKER_ID is a prefix and must be at most ${maxPrefix} characters`);
  }

  return workerId;
};
