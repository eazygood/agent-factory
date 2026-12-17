import type { Run } from '../../../entities/run.ts';

// How one publish attempt ended. `retryable` wrote nothing: the cause is in the run log and
// another attempt may do better. `ended` is not retried: it carries the run's result, already
// written, or null when the lease was lost and nothing more may be written.
export type PublishAttemptResult<T> =
  { outcome: 'done'; value: T } | { outcome: 'ended'; run: Run | null } | { outcome: 'retryable' };

export const publishDone = <T>(value: T): PublishAttemptResult<T> => ({ outcome: 'done', value });

export const publishEnded = ({ run }: { run: Run | null }): PublishAttemptResult<never> => ({
  outcome: 'ended',
  run,
});

export const publishRetryable: PublishAttemptResult<never> = { outcome: 'retryable' };
