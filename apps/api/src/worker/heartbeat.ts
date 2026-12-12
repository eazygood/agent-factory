import type { Logger } from '../types.ts';

type RenewalOutcome = 'held' | 'lost' | 'failed';

// Only a `false` from renew (no row matched) means the lease is gone. A throw is Postgres being
// unreachable, which says nothing about the lease, so it is logged and retried, never onLost.
export const startHeartbeat = ({
  renew,
  intervalMs,
  onLost,
  logger,
}: {
  renew: () => Promise<boolean>;
  intervalMs: number;
  onLost: () => void;
  logger: Logger;
}): { stop: () => Promise<void> } => {
  let stopped = false;
  let inFlight: Promise<void> | null = null;

  const attemptRenewal = async (): Promise<RenewalOutcome> => {
    try {
      return (await renew()) ? 'held' : 'lost';
    } catch (error) {
      if (!stopped) {
        logFailure({ error });
      }

      return 'failed';
    }
  };

  // A logger that throws must not turn a failed renewal into a rejected one.
  const logFailure = ({ error }: { error: unknown }): void => {
    try {
      logger.error({ err: error }, 'lease renewal failed, will retry on the next tick');
    } catch {
      // Nothing is left to report it to.
    }
  };

  // inFlight is cleared whatever happens, or every later tick would be skipped for good.
  const renewOnce = async (): Promise<void> => {
    try {
      const outcome = await attemptRenewal();

      inFlight = null;

      if (outcome !== 'lost' || stopped) {
        return;
      }

      halt();
      onLost();
    } finally {
      inFlight = null;
    }
  };

  const tick = (): void => {
    // A slow database must not stack renewals behind each other.
    if (inFlight) {
      return;
    }

    inFlight = renewOnce();
  };

  const timer = setInterval(tick, intervalMs);

  // The tick's own lost-lease path halts without waiting: it is the in-flight renewal, so
  // waiting for it there would wait for itself.
  const halt = (): void => {
    stopped = true;
    clearInterval(timer);
  };

  // Settles once the renewal in flight has, so the caller can close the database right after.
  const stop = async (): Promise<void> => {
    halt();
    await inFlight;
  };

  return { stop };
};
