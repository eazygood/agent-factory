import { CHECK_TIMEOUT_MS } from '../../../entities/run-constants.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { CheckResult } from '../../../entities/run-ports.ts';
import { attempt, halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { failRun, recordCheck } from './records.ts';

export type CheckReport = { name: string; exitCode: number };

const verdict = ({
  name,
  result: { exitCode, timedOut },
}: {
  name: string;
  result: CheckResult;
}): { message: string; passed: boolean } => {
  if (timedOut) {
    return { message: RUN_FAILURES.checkTimedOut({ name }), passed: false };
  }

  if (exitCode === null) {
    return { message: RUN_FAILURES.checkNotRun({ name }), passed: false };
  }

  if (exitCode !== 0) {
    return { message: RUN_FAILURES.checkFailed({ name, exitCode }), passed: false };
  }

  return { message: `Check "${name}" passed`, passed: true };
};

const stopped = async ({ ctx }: { ctx: RunContext }): Promise<Step<CheckReport[]>> =>
  halted({ run: await failRun({ ctx, message: RUN_FAILURES.stoppedByOperator }) });

// Each check records its own result as it finishes, so the timeline shows how far a run got. The
// first check that does not exit 0 ends the run: later checks would only bury its output.
export const runChecks = async ({
  ctx,
  prepared,
}: {
  ctx: RunContext;
  prepared: Prepared;
}): Promise<Step<CheckReport[]>> => {
  const reports: CheckReport[] = [];

  for (const { name, command } of ctx.repo.checks) {
    if (ctx.signal.aborted) {
      return stopped({ ctx });
    }

    const result = await attempt({
      ctx,
      what: `check "${name}"`,
      action: () =>
        ctx.ports.sandbox.runCheck({
          runId: ctx.claim.run.id,
          sessionCheckoutPath: prepared.sessionCheckoutPath,
          command,
          timeoutMs: CHECK_TIMEOUT_MS,
          signal: ctx.signal,
          writeLog: ctx.runLog.write,
        }),
    });

    if (ctx.signal.aborted) {
      return stopped({ ctx });
    }

    if (!result.ok) {
      return halted({ run: await failRun({ ctx, message: RUN_FAILURES.checkNotRun({ name }) }) });
    }

    const { exitCode } = result.value;
    const { message, passed } = verdict({ name, result: result.value });

    await recordCheck({ ctx, message, command, exitCode });

    if (!passed) {
      return halted({ run: await failRun({ ctx, message }) });
    }

    reports.push({ name, exitCode: 0 });
  }

  return proceed(reports);
};
