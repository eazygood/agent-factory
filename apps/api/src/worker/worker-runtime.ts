import { randomBytes } from 'node:crypto';

import type { Knex } from 'knex';

import { createDatabase } from '../adapters/postgres-adapter.ts';
import { createSimulatedAgent } from '../adapters/simulated-agent-adapter.ts';
import { loadConfig } from '../config/index.ts';
import type { AppConfig } from '../config/index.ts';
import type { CodingAgent } from '../entities/coding-agent.ts';
import type { Logger } from '../types.ts';

const WORKER_ID_RANDOM_BYTES = 2;

const AGENT_FACTORIES: Record<AppConfig['agent'], (config: AppConfig) => CodingAgent> = {
  simulated: (config) => createSimulatedAgent({ stepDelayMs: config.simulatedStepDelayMs }),
};

const consoleLogger: Logger = {
  info: (details, message) => console.log(message, JSON.stringify(details)),
  warn: (details, message) => console.warn(message, details),
  error: (details, message) => console.error(message, details),
};

export type WorkerRuntime = {
  config: AppConfig;
  db: Knex;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
};

// The worker's composition root: the one place the database and the agent are wired.
export const createWorkerRuntime = ({ env }: { env: NodeJS.ProcessEnv }): WorkerRuntime => {
  const config = loadConfig({ env });

  return {
    config,
    db: createDatabase({ config }),
    agent: AGENT_FACTORIES[config.agent](config),
    workerId: config.workerId ?? `worker-${randomBytes(WORKER_ID_RANDOM_BYTES).toString('hex')}`,
    logger: consoleLogger,
  };
};
