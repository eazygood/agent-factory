import type { FailedCheck } from '../../../entities/coding-agent.ts';
import { CHECK_TIMEOUT_MS } from '../../../entities/run-constants.ts';
import { RUN_FAILURES, type RunFailureText } from '../../../entities/run-failures.ts';
import type { CheckResult } from '../../../entities/run-ports.ts';
import type { Run } from '../../../entities/run.ts';
import { halted, proceed, settle, type RunContext, type Settled, type Step } from './context.ts';
import { ensureGateAlive, withRefusedNote } from './gate-guard.ts';
import { WORKER_SOURCE, endRun, recordEventWhileOwned } from './records.ts';

export type CheckReport = { name: string; exitCode: number };

// A failed round is the session's failure, which the next session repairs; it never ends the run.
export type CheckRound =
  | { passed: true; reports: CheckReport[] }
  | { passed: false; failure: RunFailureText; failedCheck: FailedCheck };

// 'failed' is the agent's to repair: its code failed or ran too long. 'not-run' is the sandbox's:
// no exit code means the check never ran, so another session could not fix it.
type Verdict =
  | { message: string; outcome: 'passed' }
  | { message: RunFailureText; outcome: 'failed' | 'not-run' };

const verdict = ({
  name,
  result: { exitCode, timedOut },
}: {
  name: string;
  result: CheckResult;
}): Verdict => {
  if (timedOut) {
    return { message: RUN_FAILURES.checkTimedOut({ name }), outcome: 'failed' };
  }

  if (exitCode === null) {
    return { message: RUN_FAILURES.checkNotRun({ name }), outcome: 'not-run' };
  }

  if (exitCode !== 0) {
    return { message: RUN_FAILURES.checkFailed({ name, exitCode }), outcome: 'failed' };
  }

  return { message: `Check "${name}" passed`, outcome: 'passed' };
};

const recordCheck = ({
  ctx,
  message,
  command,
  exitCode,
}: {
  ctx: RunContext;
  message: string;
  command: string;
  exitCode: number | null;
}): Promise<Run | null> =>
  recordEventWhileOwned({
    ctx,
    type: 'check_ran',
    message,
    payload: { command, exitCode, source: WORKER_SOURCE },
  });

// A sandbox that threw ran nothing, so the check has no exit code.
const traceCheck = ({
  ctx,
  name,
  startedAt,
  result,
}: {
  ctx: RunContext;
  name: string;
  startedAt: Date;
  result: Settled<CheckResult>;
}): void => {
  const endedAt = new Date();

  if (!result.ok) {
    ctx.trace.recordCheck({
      name,
      startedAt,
      endedAt,
      exitCode: null,
      timedOut: false,
      outcome: 'not-run',
    });

    return;
  }

  const { exitCode, timedOut } = result.value;
  const { outcome } = verdict({ name, result: result.value });

  ctx.trace.recordCheck({ name, startedAt, endedAt, exitCode, timedOut, outcome });
};

// Each check records its own result as it finishes, so the timeline shows how far a run got. The
// first check that does not exit 0 ends the round: later checks would only bury its output.
export const runChecks = async ({
  ctx,
  checkoutPath,
}: {
  ctx: RunContext;
  checkoutPath: string;
}): Promise<Step<CheckRound>> => {
  const reports: CheckReport[] = [];

  for (const { name, command } of ctx.repo.checks) {
    if (ctx.signal.aborted) {
      return endRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
    }

    const gate = await ensureGateAlive({ ctx });

    if (!gate.ok) {
      return gate;
    }

    const startedAt = new Date();
    const result = await settle({
      ctx,
      what: `check "${name}"`,
      action: () =>
        ctx.ports.sandbox.runCheck({
          runId: ctx.claim.run.id,
          checkoutPath,
          command,
          timeoutMs: CHECK_TIMEOUT_MS,
          signal: ctx.signal,
          writeLog: ctx.runLog.write,
          isolation: ctx.gate.isolation,
        }),
    });

    traceCheck({ ctx, name, startedAt, result });

    if (ctx.signal.aborted) {
      return endRun({ ctx, message: RUN_FAILURES.stoppedByOperator });
    }

    if (!result.ok) {
      return endRun({ ctx, message: RUN_FAILURES.checkNotRun({ name }) });
    }

    const { exitCode, rawOutputTail } = result.value;
    const { message, outcome } = verdict({ name, result: result.value });

    if (!(await recordCheck({ ctx, message, command, exitCode }))) {
      return halted({ run: null });
    }

    if (outcome === 'not-run') {
      return endRun({ ctx, message: withRefusedNote({ ctx, message }) });
    }

    if (outcome === 'failed') {
      const failedCheck = { name, redactedOutputTail: ctx.runLog.redact(rawOutputTail) };

      return proceed({ passed: false, failure: message, failedCheck });
    }

    reports.push({ name, exitCode: 0 });
  }

  return proceed({ passed: true, reports });
};
