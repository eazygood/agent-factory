import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import { NO_NETWORK_ISOLATION, type RunGate } from '../../../entities/run-isolation.ts';
import type { Run } from '../../../entities/run.ts';
import { proceed, settle, type RunContext, type Step } from './context.ts';
import { refusalRecorder } from './host-refusals.ts';
import { grantedHosts, startHostSync } from './host-sync.ts';
import { endRun } from './records.ts';

// What a claim holds before its gate opens: nothing is reachable through it.
export const NO_GATE: RunGate = {
  isolation: NO_NETWORK_ISOLATION,
  isAlive: () => Promise.resolve(false),
  setHosts: () => Promise.resolve(),
  refusedCount: () => 0,
  close: () => Promise.resolve(),
};

// Runs `work` behind the run's own gate and always closes it. A gate that cannot start fails the
// run before any agent does.
export const withGate = async ({
  ctx,
  work,
}: {
  ctx: RunContext;
  work: (gated: RunContext) => Promise<Run | null>;
}): Promise<Run | null> => {
  const refusals = refusalRecorder({ ctx });
  const opened = await settle({
    ctx,
    what: 'gate',
    action: async () => {
      const hosts = await grantedHosts({ ctx });
      const gate = await ctx.ports.gate.open({
        runId: ctx.claim.run.id,
        hosts,
        signal: ctx.signal,
        onRefusedHost: refusals.onRefusedHost,
      });

      return { gate, hosts };
    },
  });

  if (!opened.ok) {
    return (await endRun({ ctx, message: RUN_FAILURES.gateFailed })).run;
  }

  const { gate, hosts } = opened.value;
  const sync = startHostSync({ ctx, gate, hosts });

  try {
    return await work({ ...ctx, gate });
  } finally {
    await sync.stop();
    await settle({ ctx, what: 'gate close', action: () => gate.close() });
    await refusals.settled();
  }
};

// Without its gate a container reaches nothing, which looks like the agent's own failure, so this
// ends the run before another session or check is spent on it.
export const ensureGateAlive = async ({ ctx }: { ctx: RunContext }): Promise<Step<null>> =>
  (await ctx.gate.isAlive()) ? proceed(null) : endRun({ ctx, message: RUN_FAILURES.gateDown });

export const withRefusedNote = ({ ctx, message }: { ctx: RunContext; message: string }): string =>
  ctx.gate.refusedCount() > 0 ? `${message}. ${RUN_FAILURES.hostRefusedNote}` : message;
