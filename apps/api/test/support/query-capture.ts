import type { Knex } from 'knex';

export type CapturedQuery = { txId: string | null; sql: string; bindings: unknown[] };

type QueryEvent = { sql: string; bindings?: unknown[]; __knexTxId?: string };

// Knex reports a transaction's statements on the root instance, tagged with the transaction id.
export const captureQueries = async ({
  db,
  action,
}: {
  db: Knex;
  action: () => Promise<unknown>;
}): Promise<CapturedQuery[]> => {
  const queries: CapturedQuery[] = [];
  const listener = ({ sql, bindings = [], __knexTxId }: QueryEvent) => {
    queries.push({ txId: __knexTxId ?? null, sql, bindings });
  };

  db.on('query', listener);

  try {
    await action();
  } finally {
    db.removeListener('query', listener);
  }

  return queries;
};

export const transactionsOf = ({ queries }: { queries: CapturedQuery[] }): CapturedQuery[][] => {
  const byId = new Map<string, CapturedQuery[]>();

  for (const query of queries) {
    if (query.txId !== null) {
      byId.set(query.txId, [...(byId.get(query.txId) ?? []), query]);
    }
  }

  return [...byId.values()];
};

export const writesRun = ({ transaction }: { transaction: CapturedQuery[] }): boolean =>
  transaction.some(({ sql }) => sql.startsWith('update "runs"'));

const EVENT_INSERT = 'insert into "events"';

// The event type is the last column the insert names.
export const insertedEventTypes = ({ transaction }: { transaction: CapturedQuery[] }): string[] =>
  transaction
    .filter(({ sql }) => sql.startsWith(EVENT_INSERT))
    .map(({ bindings }) => String(bindings.at(-1)));

export const runWriteIsFirst = ({ transaction }: { transaction: CapturedQuery[] }): boolean => {
  const runWrite = transaction.findIndex(({ sql }) => sql.startsWith('update "runs"'));
  const eventWrite = transaction.findIndex(({ sql }) => sql.startsWith(EVENT_INSERT));

  return runWrite !== -1 && (eventWrite === -1 || runWrite < eventWrite);
};
