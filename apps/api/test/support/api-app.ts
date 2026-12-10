import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach } from 'vitest';

import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import { emptyTables, migrateFresh } from './integration-db.ts';

// The app exists only once beforeAll has run, so tests read it through a getter.
export const useApiApp = ({ env = process.env }: { env?: NodeJS.ProcessEnv } = {}): {
  app: () => FastifyInstance;
} => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ config: loadConfig({ env }), logger: false });
    await migrateFresh({ db: app.db });
  });

  afterAll(() => app.close());

  beforeEach(() => emptyTables({ db: app.db }));

  return { app: () => app };
};
