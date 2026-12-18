import { describe, expect, it } from 'vitest';

import type { Run } from '../../src/entities/run.ts';
import {
  WORKER_ERROR_OUTCOME,
  claimOutcomeOrWorkerError,
} from '../../src/managers/github/run-pipeline/claim-tracing.ts';
import { loggerCapture } from '../support/model-proxy-fixtures.ts';

const RUN_ID = 42;

const runThatThrowsWhenRead = (): Run =>
  new Proxy(
    {},
    {
      get: () => {
        throw new Error('run canary');
      },
    },
  ) as Run;

describe('claimOutcomeOrWorkerError', () => {
  it('an outcome that cannot be worked out is a worker error, logged without the error', () => {
    const logger = loggerCapture();

    const outcome = claimOutcomeOrWorkerError({
      run: runThatThrowsWhenRead(),
      runId: RUN_ID,
      logger,
    });

    expect(outcome).toEqual(WORKER_ERROR_OUTCOME);
    expect(logger.entries.map(({ message }) => message)).toEqual(['tracing failed']);
    expect(logger.entries[0]?.details).toEqual({ runId: RUN_ID });
    expect(logger.text()).not.toContain('canary');
  });

  it('a lost lease is reported as one, and logs nothing', () => {
    const logger = loggerCapture();

    const outcome = claimOutcomeOrWorkerError({ run: null, runId: RUN_ID, logger });

    expect(outcome.status).toBe('lease_lost');
    expect(logger.entries).toEqual([]);
  });
});
