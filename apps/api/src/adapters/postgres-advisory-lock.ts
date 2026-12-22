import pg from 'pg';

import type { ProcessLock } from '../entities/telegram.ts';

// A session lock lives exactly as long as its connection, so the connection is dedicated and kept
// for the life of the process: a pooled one could be recycled and drop the lock unnoticed. Null
// means another process holds the key. onLost fires if the connection dies while the lock is held;
// Postgres has then released it, and the caller must stop doing what it was locked for.
export const tryAcquireAdvisoryLock = async ({
  databaseUrl,
  key,
  onLost,
}: {
  databaseUrl: string;
  key: number;
  onLost: () => void;
}): Promise<ProcessLock | null> => {
  const client = new pg.Client({ connectionString: databaseUrl });
  let isHeld = false;

  const lose = (): void => {
    if (isHeld) {
      isHeld = false;
      onLost();
    }
  };

  // An idle client that errors with no listener would crash the process; the loss is reported.
  client.on('error', lose);
  client.on('end', lose);

  try {
    await client.connect();

    const { rows } = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS acquired',
      [key],
    );

    if (!rows[0]?.acquired) {
      await client.end();

      return null;
    }
  } catch (error) {
    await client.end().catch(() => undefined);

    throw error;
  }

  isHeld = true;

  return {
    release: async () => {
      isHeld = false;
      await client.end();
    },
  };
};
