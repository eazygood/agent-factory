import { z } from 'zod';

const DEFAULT_DATABASE_URL = 'postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory';
const DEFAULT_API_HOST = '127.0.0.1';
const DEFAULT_API_PORT = 3000;
const DEFAULT_WORKER_POLL_INTERVAL_MS = 1000;
const DEFAULT_SIMULATED_STEP_DELAY_MS = 1500;
const MAX_PORT = 65535;
// 64 is the width of the runs.worker_id column.
const WORKER_ID_PATTERN = /^[a-z0-9-]{1,64}$/;

const LogLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

const EnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).default(DEFAULT_DATABASE_URL),
  LOG_LEVEL: LogLevelSchema.default('info'),
  API_HOST: z.string().min(1).default(DEFAULT_API_HOST),
  API_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_API_PORT),
  AGENT: z.enum(['simulated']).default('simulated'),
  WORKER_ID: z.string().regex(WORKER_ID_PATTERN).optional(),
  WORKER_POLL_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(DEFAULT_WORKER_POLL_INTERVAL_MS),
  SIMULATED_STEP_DELAY_MS: z.coerce.number().int().min(0).default(DEFAULT_SIMULATED_STEP_DELAY_MS),
});

export type AppConfig = {
  databaseUrl: string;
  logLevel: z.infer<typeof LogLevelSchema>;
  apiHost: string;
  apiPort: number;
  agent: z.infer<typeof EnvSchema>['AGENT'];
  workerId: string | null;
  workerPollIntervalMs: number;
  simulatedStepDelayMs: number;
};

export const loadConfig = ({ env }: { env: NodeJS.ProcessEnv }): AppConfig => {
  const parsed = EnvSchema.parse(env);

  return {
    databaseUrl: parsed.DATABASE_URL,
    logLevel: parsed.LOG_LEVEL,
    apiHost: parsed.API_HOST,
    apiPort: parsed.API_PORT,
    agent: parsed.AGENT,
    workerId: parsed.WORKER_ID ?? null,
    workerPollIntervalMs: parsed.WORKER_POLL_INTERVAL_MS,
    simulatedStepDelayMs: parsed.SIMULATED_STEP_DELAY_MS,
  };
};
