import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tryAcquireAdvisoryLock } from '../../src/adapters/postgres-advisory-lock.ts';
import { TELEGRAM_BOT_LOCK_KEY } from '../../src/entities/telegram.ts';
import type { ProcessLock } from '../../src/entities/telegram.ts';

const UNREACHABLE_URL = 'postgres://agent_factory:agent_factory@127.0.0.1:1/none';

describe('the single owner lock', () => {
  const databaseUrl = process.env.DATABASE_URL!;
  const held: ProcessLock[] = [];
  let admin: pg.Client;

  const acquire = async ({ onLost = () => undefined }: { onLost?: () => void } = {}) => {
    const lock = await tryAcquireAdvisoryLock({ databaseUrl, key: TELEGRAM_BOT_LOCK_KEY, onLost });

    if (lock) {
      held.push(lock);
    }

    return lock;
  };

  beforeEach(async () => {
    admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
  });

  afterEach(async () => {
    await Promise.all(held.splice(0).map((lock) => lock.release().catch(() => undefined)));
    await admin.end();
  });

  it('a second bot is refused while the first holds the lock, and takes it after the release', async () => {
    const first = await acquire();

    expect(first).not.toBeNull();
    expect(await acquire()).toBeNull();

    await first!.release();

    expect(await acquire()).not.toBeNull();
  });

  it('releasing the lock does not count as losing it', async () => {
    const onLost = vi.fn();
    const lock = await acquire({ onLost });

    await lock!.release();

    expect(onLost).not.toHaveBeenCalled();
  });

  it('a dropped connection reports the loss, and the key is free again', async () => {
    const onLost = vi.fn();

    await acquire({ onLost });

    const { rows } = await admin.query<{ pid: number }>(
      "SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND objid = $1 AND granted",
      [TELEGRAM_BOT_LOCK_KEY],
    );

    expect(rows).toHaveLength(1);
    await admin.query('SELECT pg_terminate_backend($1)', [rows[0]!.pid]);
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1));

    expect(await acquire()).not.toBeNull();
  });

  it('an unreachable database throws, and nothing is reported lost', async () => {
    const onLost = vi.fn();

    await expect(
      tryAcquireAdvisoryLock({ databaseUrl: UNREACHABLE_URL, key: TELEGRAM_BOT_LOCK_KEY, onLost }),
    ).rejects.toThrow();
    expect(onLost).not.toHaveBeenCalled();
  });
});
