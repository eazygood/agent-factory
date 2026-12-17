import { setTimeout as sleep } from 'node:timers/promises';

import { PUBLISH_ATTEMPTS, PUBLISH_BACKOFF_MS } from '../../../entities/run-constants.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import {
  halted,
  proceed,
  type RunContext,
  type Step,
  type WaitBeforeNextAttempt,
} from './context.ts';
import type { PublishAttemptResult } from './publish-attempt.ts';
import { clearToPublish } from './publish-clearance.ts';
import { endRun } from './records.ts';

const ABORT_ERROR_NAME = 'AbortError';

const isAbortError = ({ error }: { error: unknown }): boolean =>
  error instanceof Error && error.name === ABORT_ERROR_NAME;

export const abortableSleep: WaitBeforeNextAttempt = async ({ delayMs, signal }) => {
  try {
    await sleep(delayMs, undefined, { signal });
  } catch (error: unknown) {
    if (!isAbortError({ error })) {
      throw error;
    }
  }
};

// Each attempt starts with the ownership and stop check, so a stop that cut a wait short or a
// lease the sweep took during it ends the run there. Only a failure of the last attempt reaches
// the timeline, as the fixed publish message; an earlier one is in the run log alone. The last
// attempt has no backoff entry after it: the two constants are held together by a test.
export const withPublishRetries = async <T>({
  ctx,
  attemptPublish,
}: {
  ctx: RunContext;
  attemptPublish: () => Promise<PublishAttemptResult<T>>;
}): Promise<Step<T>> => {
  for (let attemptNumber = 1; attemptNumber <= PUBLISH_ATTEMPTS; attemptNumber += 1) {
    const cleared = await clearToPublish({ ctx });

    if (!cleared.ok) {
      return cleared;
    }

    const result = await attemptPublish();

    if (result.outcome === 'done') {
      return proceed(result.value);
    }

    if (result.outcome === 'ended') {
      return halted({ run: result.run });
    }

    const delayMs = PUBLISH_BACKOFF_MS[attemptNumber - 1];

    if (delayMs !== undefined) {
      await ctx.waitBeforeNextAttempt({ delayMs, signal: ctx.signal });
    }
  }

  return endRun({ ctx, message: RUN_FAILURES.publishFailed });
};
