import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { startHeartbeat } from '../../src/worker/heartbeat.ts';

const INTERVAL_MS = 30_000;
const TICKS_WHILE_STOPPING = 3;

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

type Renewal = {
  renew: () => Promise<boolean>;
  resolve: (held: boolean) => void;
  reject: (error: Error) => void;
};

// A renew that stays in flight until the test settles it.
const pendingRenewal = (): Renewal => {
  const settle: Pick<Renewal, 'resolve' | 'reject'> = {
    resolve: () => undefined,
    reject: () => undefined,
  };

  return {
    renew: () =>
      new Promise<boolean>((resolve, reject) => {
        settle.resolve = resolve;
        settle.reject = reject;
      }),
    resolve: (held) => settle.resolve(held),
    reject: (error) => settle.reject(error),
  };
};

// Wrapped so that a stop() that returns nothing, as it did before it waited, fails on the
// assertions about timing instead of on a TypeError.
const track = (result: Promise<void>): { settled: boolean } => {
  const state = { settled: false };

  void Promise.resolve(result).then(() => {
    state.settled = true;
  });

  return state;
};

const startWith = ({
  renew,
  onLost = vi.fn<() => void>(),
}: {
  renew: () => Promise<boolean>;
  onLost?: Mock<() => void>;
}) => {
  const logger = silentLogger();
  const heartbeat = startHeartbeat({ renew, intervalMs: INTERVAL_MS, onLost, logger });

  return { heartbeat, onLost, logger };
};

const advance = ({ ticks = 1 }: { ticks?: number } = {}) =>
  vi.advanceTimersByTimeAsync(INTERVAL_MS * ticks);

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('startHeartbeat: stop waits for the renewal in flight', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a renewal is in flight', () => {
    it.each([
      { outcome: 'resolves true', settle: (renewal: Renewal) => renewal.resolve(true) },
      { outcome: 'resolves false', settle: (renewal: Renewal) => renewal.resolve(false) },
      { outcome: 'throws', settle: (renewal: Renewal) => renewal.reject(new Error('late')) },
    ])('resolves only once it settles, and says nothing when it $outcome', async ({ settle }) => {
      const renewal = pendingRenewal();
      const { heartbeat, onLost, logger } = startWith({ renew: renewal.renew });

      await advance();

      const stopping = track(heartbeat.stop());

      await advance({ ticks: TICKS_WHILE_STOPPING });

      expect(stopping.settled).toBe(false);

      settle(renewal);
      await flush();

      expect(stopping.settled).toBe(true);
      expect(onLost).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).not.toHaveBeenCalled();
    });

    it('is idempotent: every call waits for it, and a call after it settled resolves', async () => {
      const renewal = pendingRenewal();
      const { heartbeat } = startWith({ renew: renewal.renew });

      await advance();

      const first = track(heartbeat.stop());
      const second = track(heartbeat.stop());

      await flush();

      expect([first.settled, second.settled]).toEqual([false, false]);

      renewal.resolve(true);
      await flush();

      expect([first.settled, second.settled]).toEqual([true, true]);
      await expect(heartbeat.stop()).resolves.toBeUndefined();
    });
  });

  describe('no renewal is in flight', () => {
    it.each([
      { when: 'before the first tick', ticks: 0 },
      { when: 'after a renewal has settled', ticks: 1 },
    ])('resolves at once $when, and no renewal starts afterwards', async ({ ticks }) => {
      const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
      const { heartbeat } = startWith({ renew });

      await advance({ ticks });

      await expect(heartbeat.stop()).resolves.toBeUndefined();
      await advance({ ticks: TICKS_WHILE_STOPPING });

      expect(renew).toHaveBeenCalledTimes(ticks);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the lease is lost', () => {
    it('lets onLost call stop without waiting on itself, and calls onLost once', async () => {
      const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
      const calls: { settled: boolean }[] = [];
      const { heartbeat, onLost } = startWith({
        renew,
        onLost: vi.fn(() => {
          calls.push(track(heartbeat.stop()));
        }),
      });

      await advance({ ticks: TICKS_WHILE_STOPPING });

      expect(onLost).toHaveBeenCalledOnce();
      expect(renew).toHaveBeenCalledOnce();
      expect(calls.map(({ settled }) => settled)).toEqual([true]);
      expect(vi.getTimerCount()).toBe(0);
      await expect(heartbeat.stop()).resolves.toBeUndefined();
    });
  });

  describe('the logger throws', () => {
    it('still renews on the next tick, and stop resolves', async () => {
      const renew = vi
        .fn<() => Promise<boolean>>()
        .mockRejectedValueOnce(new Error('database unreachable'))
        .mockResolvedValue(true);
      const logger = {
        ...silentLogger(),
        error: vi.fn(() => {
          throw new Error('logger broke');
        }),
      };
      const heartbeat = startHeartbeat({ renew, intervalMs: INTERVAL_MS, onLost: vi.fn(), logger });

      await advance({ ticks: 2 });

      expect(logger.error).toHaveBeenCalledOnce();
      expect(renew).toHaveBeenCalledTimes(2);
      await expect(heartbeat.stop()).resolves.toBeUndefined();
    });
  });
});
