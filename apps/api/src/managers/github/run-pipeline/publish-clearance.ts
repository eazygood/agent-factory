import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { halted, proceed, type RunContext, type Step } from './context.ts';
import { endRun } from './records.ts';
import * as runManager from '../../run-manager.ts';

// A renewal that matches no row means the sweep took the run: nothing more may be published.
const stillOwned = async ({ ctx }: { ctx: RunContext }): Promise<boolean> =>
  Boolean(
    await runManager.renewLease({ db: ctx.db, runId: ctx.claim.run.id, workerId: ctx.workerId }),
  );

// The last await before a write to GitHub. No adapter is trusted to honour the signal, and a push
// or a pull request cannot be taken back, so a stop is looked for here, after the renewal, with
// nothing awaited between this check and the call it guards.
export const clearToPublish = async ({ ctx }: { ctx: RunContext }): Promise<Step<'clear'>> => {
  if (!(await stillOwned({ ctx }))) {
    return halted({ run: null });
  }

  if (ctx.signal.aborted) {
    return endRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
  }

  return proceed('clear');
};
