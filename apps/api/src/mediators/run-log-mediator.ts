import type { Readable } from 'node:stream';

import type { Knex } from 'knex';

import type { RunLogReaderPort } from '../entities/run-log-reader.ts';
import { RunLogNotFoundError } from '../errors/errors.ts';
import * as runManager from '../managers/run-manager.ts';

// Every way of having no log, a missing run included, answers the same 404, so the route does
// not tell a caller which run ids exist.
export const openRunLog = async ({
  db,
  runLogs,
  runId,
}: {
  db: Knex;
  runLogs: RunLogReaderPort;
  runId: number;
}): Promise<Readable> => {
  const run = await runManager.findOne({ db, runId });

  if (run === null || run.logPath === null) {
    throw new RunLogNotFoundError({ runId });
  }

  const log = await runLogs.open({ logPath: run.logPath });

  if (log === null) {
    throw new RunLogNotFoundError({ runId });
  }

  return log;
};
