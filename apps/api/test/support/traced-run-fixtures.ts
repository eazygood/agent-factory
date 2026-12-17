import type { Knex } from 'knex';

import type { RunTracingPort } from '../../src/entities/run-tracing.ts';
import type { Logger } from '../../src/types.ts';
import { runScenario } from './github-run-fixtures.ts';
import { loggerCapture } from './model-proxy-fixtures.ts';
import { readRunRow } from './run-lease-fixtures.ts';
import { TRACE_ID, meteringModelAccess } from './run-tracing-fixtures.ts';
import { checkFailing, checksReturning } from './session-loop-fixtures.ts';

// A run whose first check fails, so a repair session follows; it passes the second time.
export const tracedRepairRun = ({
  db,
  tracing,
  logger,
  callsPerSession,
}: {
  db: Knex;
  tracing: RunTracingPort;
  logger?: Logger;
  callsPerSession?: number;
}) =>
  runScenario({
    db,
    traceId: TRACE_ID,
    logger,
    ports: {
      tracing,
      modelAccess: meteringModelAccess({ callsPerSession }),
      sandbox: checksReturning({ results: [checkFailing()] }),
    },
  });

// What a run leaves behind besides its trace: the same whatever the tracing port does. `logger`
// is the pipeline's own, which tracing faults write their fixed message to.
export const tracedRunOutcome = async ({
  db,
  tracing,
  callsPerSession,
}: {
  db: Knex;
  tracing: RunTracingPort;
  callsPerSession?: number;
}) => {
  const logger = loggerCapture();
  const { claim, run, events } = await tracedRepairRun({ db, tracing, logger, callsPerSession });
  const row = await readRunRow({ db, runId: claim.run.id });

  return {
    logger,
    outcome: {
      status: run?.status,
      events,
      pullRequest: { number: row.pull_request_number, url: row.pull_request_url },
    },
  };
};
