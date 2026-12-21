import { z } from 'zod';

import type { LangfuseSettings } from '../adapters/tracing/langfuse-tracing-adapter.ts';
import { WORKER_ID_PATTERN } from '../entities/container-labels.ts';
import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../entities/coding-agent.ts';
import {
  HEADLESS_ENV_SHAPE,
  addHeadlessIssues,
  headlessConfig,
  omitEmptyHeadlessVars,
} from './headless.ts';
import type { HeadlessConfig } from './headless.ts';
import { GITHUB_APP_SLUG_ENV_SHAPE, appBotLoginOf, omitEmptyTelegramVars } from './telegram.ts';
import {
  TRACING_ENV_SHAPE,
  addTracingIssues,
  omitEmptyTracingVars,
  traceLinksConfig,
  tracingConfig,
} from './tracing.ts';
import type { TraceLinksConfig } from './tracing.ts';

const DEFAULT_DATABASE_URL = 'postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory';
const DEFAULT_API_HOST = '127.0.0.1';
const DEFAULT_API_PORT = 3000;
const DEFAULT_WORKER_POLL_INTERVAL_MS = 1000;
const DEFAULT_SIMULATED_STEP_DELAY_MS = 1500;
const MAX_PORT = 65535;
const MIN_WEBHOOK_SECRET_LENGTH = 16;
// `openssl rand -hex 32` yields 64 characters; 32 keeps a guessing attack out of reach.
const MIN_API_TOKEN_LENGTH = 32;
// 39 is GitHub's longest login.
const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9-]{1,39}$/;

const LogLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

const EnvSchema = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).default(DEFAULT_DATABASE_URL),
    LOG_LEVEL: LogLevelSchema.default('info'),
    API_HOST: z.string().min(1).default(DEFAULT_API_HOST),
    API_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_API_PORT),
    AGENT: z.enum([SIMULATED_AGENT_NAME, HEADLESS_AGENT_NAME]).default(SIMULATED_AGENT_NAME),
    WORKER_ID: z.string().regex(WORKER_ID_PATTERN).optional(),
    WORKER_POLL_INTERVAL_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_WORKER_POLL_INTERVAL_MS),
    SIMULATED_STEP_DELAY_MS: z.coerce
      .number()
      .int()
      .min(0)
      .default(DEFAULT_SIMULATED_STEP_DELAY_MS),
    GITHUB_WEBHOOK_SECRET: z.string().min(MIN_WEBHOOK_SECRET_LENGTH).optional(),
    FACTORY_GITHUB_OWNER: z.string().regex(GITHUB_OWNER_PATTERN).optional(),
    FACTORY_API_TOKEN: z.string().min(MIN_API_TOKEN_LENGTH).optional(),
    SMEE_URL: z.url({ protocol: /^https$/ }).optional(),
    ...HEADLESS_ENV_SHAPE,
    ...TRACING_ENV_SHAPE,
    ...GITHUB_APP_SLUG_ENV_SHAPE,
  })
  // A secret without an owner (or the reverse) would leave intake half configured.
  .superRefine((env, ctx) => {
    if (env.GITHUB_WEBHOOK_SECRET && !env.FACTORY_GITHUB_OWNER) {
      ctx.addIssue({
        code: 'custom',
        path: ['FACTORY_GITHUB_OWNER'],
        message: 'FACTORY_GITHUB_OWNER is required when GITHUB_WEBHOOK_SECRET is set',
      });
    }
    if (env.FACTORY_GITHUB_OWNER && !env.GITHUB_WEBHOOK_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['GITHUB_WEBHOOK_SECRET'],
        message: 'GITHUB_WEBHOOK_SECRET is required when FACTORY_GITHUB_OWNER is set',
      });
    }
    // A repo's allowlist decides who can start a run, so GitHub intake never runs with the
    // route that edits it left open.
    if (env.GITHUB_WEBHOOK_SECRET && env.FACTORY_GITHUB_OWNER && !env.FACTORY_API_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['FACTORY_API_TOKEN'],
        message: 'FACTORY_API_TOKEN is required when GitHub intake is configured',
      });
    }
    addHeadlessIssues({ env, ctx });
    addTracingIssues({ env, ctx });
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
  // appBotLogin is the App's own sender login, which the trigger accepts; null without a slug.
  github: { webhookSecret: string; owner: string; appBotLogin: string | null } | null;
  apiToken: string | null;
  smeeUrl: string | null;
  headless: HeadlessConfig | null;
  // The worker's three Langfuse variables; null leaves tracing off.
  tracing: LangfuseSettings | null;
  // The API's two, for the links to a run's trace.
  traceLinks: TraceLinksConfig | null;
};

const githubConfig = ({ parsed }: { parsed: z.infer<typeof EnvSchema> }): AppConfig['github'] => {
  if (!parsed.GITHUB_WEBHOOK_SECRET || !parsed.FACTORY_GITHUB_OWNER) {
    return null;
  }

  return {
    webhookSecret: parsed.GITHUB_WEBHOOK_SECRET,
    // GitHub logins are case-insensitive; compare them lowercased everywhere.
    owner: parsed.FACTORY_GITHUB_OWNER.toLowerCase(),
    appBotLogin: parsed.GITHUB_APP_SLUG ? appBotLoginOf({ slug: parsed.GITHUB_APP_SLUG }) : null,
  };
};

const omitEmptyVars = ({ env }: { env: NodeJS.ProcessEnv }): NodeJS.ProcessEnv =>
  omitEmptyTelegramVars({ env: omitEmptyHeadlessVars({ env: omitEmptyTracingVars({ env }) }) });

export const loadConfig = ({ env }: { env: NodeJS.ProcessEnv }): AppConfig => {
  const parsed = EnvSchema.parse(omitEmptyVars({ env }));

  return {
    databaseUrl: parsed.DATABASE_URL,
    logLevel: parsed.LOG_LEVEL,
    apiHost: parsed.API_HOST,
    apiPort: parsed.API_PORT,
    agent: parsed.AGENT,
    workerId: parsed.WORKER_ID ?? null,
    workerPollIntervalMs: parsed.WORKER_POLL_INTERVAL_MS,
    simulatedStepDelayMs: parsed.SIMULATED_STEP_DELAY_MS,
    github: githubConfig({ parsed }),
    apiToken: parsed.FACTORY_API_TOKEN ?? null,
    smeeUrl: parsed.SMEE_URL ?? null,
    headless: headlessConfig({ env: parsed }),
    tracing: tracingConfig({ env: parsed }),
    traceLinks: traceLinksConfig({ env: parsed }),
  };
};
