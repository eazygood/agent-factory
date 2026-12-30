import type { Knex } from 'knex';

import type { RunConversation } from '../../../entities/run-conversation.ts';
import type { RunLog } from '../../../entities/run-log.ts';
import type { CallLimits, RunPorts } from '../../../entities/run-ports.ts';
import type { Repo } from '../../../entities/repo.ts';
import type { RunGate } from '../../../entities/run-isolation.ts';
import type { ClaimTrace } from '../../../entities/run-tracing.ts';
import type { Run } from '../../../entities/run.ts';
import type { Logger } from '../../../types.ts';
import type { ClaimedRun } from '../../worker-manager.ts';

// Resolves once `delayMs` has passed, or at once when `signal` aborts, so a stop cuts a wait short
// and the next ownership check turns it into the operator's stop. Any other error is a bug and
// rejects.
export type WaitBeforeNextAttempt = (input: {
  delayMs: number;
  signal: AbortSignal;
}) => Promise<void>;

// What one run needs at every stage. `runLog` starts as a log that discards every line and is
// replaced once the workspace names the log's path, so a failure before that point has somewhere
// harmless to write. `trace` records the claim's spans, and records nothing when tracing is off.
export type RunContext = {
  db: Knex;
  claim: ClaimedRun;
  repo: Repo;
  ports: RunPorts;
  workerId: string;
  owner: string;
  signal: AbortSignal;
  limits: CallLimits;
  logger: Logger;
  runLog: RunLog;
  trace: ClaimTrace;
  gate: RunGate;
  waitBeforeNextAttempt: WaitBeforeNextAttempt;
};

export type Prepared = {
  baseClonePath: string;
  sessionCheckoutPath: string;
  checkCheckoutPath: string;
  publishPath: string;
  controlPath: string;
  baseCommit: string;
  defaultBranch: string;
  branch: string;
  // Read at the default branch's head, so no patch can shorten the list it is checked against.
  protectedPaths: string[];
  // For a review run, the reviewed code as a patch on `baseCommit` and the tree it makes: the
  // first session starts from it, and a session that ends on that tree changed nothing.
  startingPatch: string | null;
  reviewedTree: string | null;
  // For a conflict run, the branch's tip as this claim merged it, and the paths that conflicted.
  merge: { tip: string; conflictPaths: string[] } | null;
  // For a check fix run, the branch's tip it started from: the owner's commits on it are accepted.
  checkFixTip?: string;
  conversation: RunConversation;
};

// What the host's clone of the repository yields. `baseCommit` is the default branch's head until
// a review round moves it back to where the branch left it.
export type BaseClone = Pick<
  Prepared,
  'baseClonePath' | 'baseCommit' | 'defaultBranch' | 'branch' | 'protectedPaths'
>;

// A failed step carries the run's final result: the failed run, or null when the lease was lost
// and nothing more may be written.
export type Step<T> = { ok: true; value: T } | { ok: false; run: Run | null };

export const proceed = <T>(value: T): Step<T> => ({ ok: true, value });

export const halted = ({ run }: { run: Run | null }): { ok: false; run: Run | null } => ({
  ok: false,
  run,
});

// What `settle` returns: the action's value, or a failure whose error was already reported.
export type Settled<T> = { ok: true; value: T } | { ok: false };

// The error text goes to the run log, which redacts it, and to the logger. It never goes to the
// timeline: the caller turns a failed call into a fixed message.
export const reportError = ({
  ctx,
  what,
  error,
}: {
  ctx: RunContext;
  what: string;
  error: unknown;
}): void => {
  const detail = error instanceof Error ? error.message : String(error);

  ctx.runLog.write(`${what} failed: ${detail}`);
  ctx.logger.error(
    { err: error, runId: ctx.claim.run.id, workerId: ctx.workerId },
    `${what} failed`,
  );
};

// Runs `action` and reports a throw instead of rethrowing it, so a caller decides what a failed
// call means for the run.
export const settle = async <T>({
  ctx,
  what,
  action,
}: {
  ctx: RunContext;
  what: string;
  action: () => Promise<T> | T;
}): Promise<Settled<T>> => {
  try {
    return { ok: true, value: await action() };
  } catch (error: unknown) {
    reportError({ ctx, what, error });

    return { ok: false };
  }
};
