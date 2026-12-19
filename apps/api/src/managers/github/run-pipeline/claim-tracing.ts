import { usageStateOf } from '../../../entities/model-usage.ts';
import type { Repo } from '../../../entities/repo.ts';
import type { RunPorts } from '../../../entities/run-ports.ts';
import {
  NO_CLAIM_TRACE,
  TRACING_FAILED,
  guardedClaimTrace,
  type ClaimOutcome,
  type ClaimTrace,
} from '../../../entities/run-tracing.ts';
import type { Run } from '../../../entities/run.ts';
import type { Logger } from '../../../types.ts';
import type { ClaimedRun } from '../../worker-manager.ts';

export const WORKER_ERROR_OUTCOME: ClaimOutcome = {
  status: 'worker_error',
  pullRequest: null,
  usage: null,
  usageState: null,
};

// A claim made with tracing off has no trace id, and records nothing. Whatever the port hands
// back is guarded here too, so no tracing port, however broken, can change the run.
export const startClaimTrace = ({
  ports,
  claim,
  repo,
  workerId,
  logger,
}: {
  ports: RunPorts;
  claim: ClaimedRun;
  repo: Repo;
  workerId: string;
  logger: Logger;
}): ClaimTrace => {
  const { run, ticket } = claim;

  if (run.traceId === null) {
    return NO_CLAIM_TRACE;
  }

  const onError = () => logger.warn({ runId: run.id }, TRACING_FAILED);

  try {
    const trace = ports.tracing.startClaim({
      claim: {
        traceId: run.traceId,
        runId: run.id,
        ticketId: ticket.id,
        repoOwner: repo.owner,
        repoName: repo.name,
        issueNumber: ticket.issueNumber,
        workerId,
        claimNumber: run.claimCount,
      },
    });

    return guardedClaimTrace({ trace, onError });
  } catch {
    onError();

    return NO_CLAIM_TRACE;
  }
};

// Null is the lost lease, or a settle that failed every try: either way the run is no longer this
// worker's to write or report on, and the sweep finishes it.
const claimOutcomeOf = ({ run }: { run: Run | null }): ClaimOutcome => {
  if (run === null) {
    return { status: 'lease_lost', pullRequest: null, usage: null, usageState: null };
  }

  const { status, pullRequestNumber, pullRequestUrl, usage, usageIncomplete } = run;
  const pullRequest =
    pullRequestNumber === null || pullRequestUrl === null
      ? null
      : { number: pullRequestNumber, url: pullRequestUrl };

  if (usage === null) {
    return { status, pullRequest, usage: null, usageState: null };
  }

  return {
    status,
    pullRequest,
    usage,
    usageState: usageStateOf({
      status,
      usageFinalAt: usage.usageFinalAt,
      unknownCalls: usage.unknownCalls,
      usageIncomplete,
    }),
  };
};

// Describing the outcome is tracing's work, so a throw here must not change the run: the claim is
// reported as a worker error, which is all its trace then knows.
export const claimOutcomeOrWorkerError = ({
  run,
  runId,
  logger,
}: {
  run: Run | null;
  runId: number;
  logger: Logger;
}): ClaimOutcome => {
  try {
    return claimOutcomeOf({ run });
  } catch {
    logger.warn({ runId }, TRACING_FAILED);

    return WORKER_ERROR_OUTCOME;
  }
};
