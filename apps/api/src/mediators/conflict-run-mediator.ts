import type { ResolveConflictsResponse } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { ConflictRunRefusedError } from '../errors/conflict-run-refused-error.ts';
import { conflictRunManager } from '../managers/index.ts';

export const resolveConflicts = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<ResolveConflictsResponse> => {
  const result = await conflictRunManager.requestConflictResolution({
    db,
    ticketId,
    source: 'dashboard',
  });

  if (!result.queued) {
    throw new ConflictRunRefusedError({ refusal: result.refusal });
  }

  return { runId: result.runId };
};
