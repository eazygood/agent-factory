import type { Knex } from 'knex';

import type { ModelUsage } from '../entities/model-usage.ts';
import type { Run, RunBilling, TicketUsageTotal } from '../entities/run.ts';
import * as runUsageRepository from '../repositories/run-usage-repository.ts';

type Lease = { db: Knex; runId: number; workerId: string };

// Fenced like the other lease writes: null means this worker no longer owns a running run.
export const recordAgentStart = ({
  db,
  runId,
  workerId,
  billing,
}: Lease & { billing: RunBilling }): Promise<Run | null> =>
  runUsageRepository.recordAgentStart({ db, runId, workerId, billing });

export const recordUsage = ({
  db,
  runId,
  workerId,
  usage,
}: Lease & { usage: ModelUsage }): Promise<Run | null> =>
  runUsageRepository.recordUsage({ db, runId, workerId, usage });

export const recordFinalUsage = ({
  db,
  runId,
  workerId,
  usage,
}: Lease & { usage: ModelUsage }): Promise<Run | null> =>
  runUsageRepository.recordFinalUsage({ db, runId, workerId, usage });

// A ticket with no started attempt has no entry in the result.
export const sumUsageByTicketIds = ({
  db,
  ticketIds,
}: {
  db: Knex;
  ticketIds: number[];
}): Promise<TicketUsageTotal[]> => runUsageRepository.sumUsageByTicketIds({ db, ticketIds });
