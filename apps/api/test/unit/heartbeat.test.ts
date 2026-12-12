import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startHeartbeat } from '../../src/worker/heartbeat.ts';

const INTERVAL_MS = 30_000;

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const start = ({ renew }: { renew: () => Promise<boolean> }) => {
  const onLost = vi.fn();
  const logger = silentLogger();
  const heartbeat = startHeartbeat({ renew, intervalMs: INTERVAL_MS, onLost, logger });

  return { heartbeat, onLost, logger };
};

const tick = ({ times = 1 }: { times?: number } = {}) =>
  vi.advanceTimersByTimeAsync(INTERVAL_MS * times);

describe('startHeartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not renew before the first interval', async () => {
    const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const { heartbeat } = start({ renew });

    await vi.advanceTimersByTimeAsync(INTERVAL_MS - 1);

    expect(renew).not.toHaveBeenCalled();
    void heartbeat.stop();
  });

  it('renews every interval while the lease is held', async () => {
    const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const { heartbeat, onLost } = start({ renew });

    await tick({ times: 3 });

    expect(renew).toHaveBeenCalledTimes(3);
    expect(onLost).not.toHaveBeenCalled();
    void heartbeat.stop();
  });

  it('calls onLost once and stops the timer when no row matched', async () => {
    const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(false);
    const { onLost } = start({ renew });

    await tick({ times: 5 });

    expect(onLost).toHaveBeenCalledOnce();
    expect(renew).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe('when renew throws, for instance with Postgres unreachable', () => {
    it('logs it and retries, and a later true leaves the lease alone', async () => {
      const renew = vi
        .fn<() => Promise<boolean>>()
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValue(true);
      const { heartbeat, onLost, logger } = start({ renew });

      await tick({ times: 3 });

      expect(renew).toHaveBeenCalledTimes(3);
      expect(logger.error).toHaveBeenCalledOnce();
      expect(onLost).not.toHaveBeenCalled();
      void heartbeat.stop();
    });

    it('keeps the timer running through several failures in a row, without onLost', async () => {
      const renew = vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error('timeout'));
      const { heartbeat, onLost, logger } = start({ renew });

      await tick({ times: 6 });

      expect(renew).toHaveBeenCalledTimes(6);
      expect(logger.error).toHaveBeenCalledTimes(6);
      expect(onLost).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(1);
      void heartbeat.stop();
    });

    it('calls onLost once when a failure is followed by a false', async () => {
      const renew = vi
        .fn<() => Promise<boolean>>()
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValue(false);
      const { onLost } = start({ renew });

      await tick({ times: 4 });

      expect(renew).toHaveBeenCalledTimes(2);
      expect(onLost).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('logs the failure and that it will retry, never the connection details', async () => {
      const renew = vi.fn<() => Promise<boolean>>().mockRejectedValue(new Error('boom'));
      const { heartbeat, logger } = start({ renew });

      await tick();

      const [details, message] = logger.error.mock.calls[0] as [{ err: Error }, string];

      expect(details.err.message).toBe('boom');
      expect(message).toMatch(/retry/);
      void heartbeat.stop();
    });
  });

  it('skips a tick while the previous renew is still in flight', async () => {
    let resolveRenew: (held: boolean) => void = () => undefined;
    const renew = vi.fn<() => Promise<boolean>>().mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRenew = resolve;
        }),
    );
    const { heartbeat, onLost } = start({ renew });

    await tick({ times: 3 });

    expect(renew).toHaveBeenCalledOnce();

    resolveRenew(true);
    await tick();

    expect(renew).toHaveBeenCalledTimes(2);
    expect(onLost).not.toHaveBeenCalled();
    void heartbeat.stop();
  });

  describe('stop', () => {
    it('stops renewing', async () => {
      const renew = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
      const { heartbeat } = start({ renew });

      await tick();
      void heartbeat.stop();
      await tick({ times: 3 });

      expect(renew).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('is idempotent', async () => {
      const { heartbeat } = start({ renew: () => Promise.resolve(true) });

      await heartbeat.stop();

      await expect(heartbeat.stop()).resolves.toBeUndefined();
    });

    it('does not call onLost for a renew that resolves false after stop', async () => {
      let resolveRenew: (held: boolean) => void = () => undefined;
      const renew = vi.fn<() => Promise<boolean>>().mockImplementation(
        () =>
          new Promise<boolean>((resolve) => {
            resolveRenew = resolve;
          }),
      );
      const { heartbeat, onLost } = start({ renew });

      await tick();
      void heartbeat.stop();
      resolveRenew(false);
      await tick();

      expect(onLost).not.toHaveBeenCalled();
    });

    it('does not log a renew that throws after stop', async () => {
      let rejectRenew: (error: Error) => void = () => undefined;
      const renew = vi.fn<() => Promise<boolean>>().mockImplementation(
        () =>
          new Promise<boolean>((_resolve, reject) => {
            rejectRenew = reject;
          }),
      );
      const { heartbeat, logger } = start({ renew });

      await tick();
      void heartbeat.stop();
      rejectRenew(new Error('late'));
      await tick();

      expect(logger.error).not.toHaveBeenCalled();
    });
  });
});
