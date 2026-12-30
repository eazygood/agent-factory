import type { FixChecksResponse } from '@agent-factory/contracts';
import type { Knex } from 'knex';

import { CheckFixRefusedError } from '../errors/check-fix-refused-error.ts';
import { checkFixManager } from '../managers/index.ts';

export const fixChecks = async ({
  db,
  ticketId,
}: {
  db: Knex;
  ticketId: number;
}): Promise<FixChecksResponse> => {
  const result = await checkFixManager.requestCheckFix({
    db,
    ticketId,
    source: 'dashboard',
  });

  if (!result.queued) {
    throw new CheckFixRefusedError({ refusal: result.refusal });
  }

  return { runId: result.runId };
};
