import type { RunGate } from '../../../entities/run-isolation.ts';
import type { RunContext } from './context.ts';
import * as networkRequestManager from '../../network-request-manager.ts';

export const HOST_SYNC_INTERVAL_MS = 2000;

// The repo's hosts plus those the owner has granted this ticket, on this run or an earlier one.
export const grantedHosts = async ({ ctx }: { ctx: RunContext }): Promise<string[]> => {
  const granted = await networkRequestManager.findAllowedHostsByTicket({
    db: ctx.db,
    ticketId: ctx.claim.ticket.id,
  });

  return [...new Set([...ctx.repo.allowedHosts, ...granted])];
};

const keyOf = (hosts: string[]): string => [...hosts].sort().join(' ');

// Reloads the running gate when the owner answers. `hosts` is what the gate opened with.
export const startHostSync = ({
  ctx,
  gate,
  hosts,
}: {
  ctx: RunContext;
  gate: RunGate;
  hosts: string[];
}): { stop: () => Promise<void> } => {
  let applied = keyOf(hosts);
  let stopped = false;
  let running = Promise.resolve();
  let timer: NodeJS.Timeout;

  const sync = async (): Promise<void> => {
    const next = await grantedHosts({ ctx });

    if (keyOf(next) === applied) {
      return;
    }

    await gate.setHosts({ hosts: next });
    applied = keyOf(next);
  };

  // A failed reload is retried on the next tick and never fails the run.
  const report = (error: unknown): void => {
    const { code } = error as { code?: unknown };

    ctx.logger.warn({ code, runId: ctx.claim.run.id }, 'host sync failed');
  };

  const schedule = (): void => {
    timer = setTimeout(() => {
      running = sync()
        .catch(report)
        .finally(() => {
          if (!stopped) {
            schedule();
          }
        });
    }, HOST_SYNC_INTERVAL_MS);
  };

  schedule();

  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
};
