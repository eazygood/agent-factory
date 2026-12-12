import fp from 'fastify-plugin';

import { createRunLogReader } from '../adapters/run-log-reader-adapter.ts';
import type { AppConfig } from '../config/index.ts';
import type { RunLogReaderPort } from '../entities/run-log-reader.ts';

declare module 'fastify' {
  interface FastifyInstance {
    runLogs: RunLogReaderPort;
  }
}

// An API without the headless agent has no workspaces directory, so it serves no log at all.
export const runLogPlugin = fp<{ config: AppConfig }>((app, { config }) => {
  app.decorate(
    'runLogs',
    createRunLogReader({ workspacesDir: config.headless?.workspacesDir ?? null }),
  );

  return Promise.resolve();
});
