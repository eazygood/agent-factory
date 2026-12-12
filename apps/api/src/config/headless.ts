import { homedir } from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';

const DEFAULT_WORKSPACES_DIR = '~/.agent-factory/workspaces';
const HOME_PREFIX = '~';

const REQUIRED_MESSAGE = ' is required when AGENT=claude-headless';
const APP_ID_MESSAGE = `GITHUB_APP_ID${REQUIRED_MESSAGE} and must be a positive integer`;

// Raw strings only: the strict schema below runs for the headless agent alone, so a simulated
// worker ignores these variables even when they are set wrongly.
export const HEADLESS_ENV_SHAPE = {
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_PRIVATE_KEY_PATH: z.string().optional(),
  FACTORY_ANTHROPIC_API_KEY: z.string().optional(),
  FACTORY_WORKSPACES_DIR: z.string().optional(),
};

const HEADLESS_ENV_NAMES = Object.keys(HEADLESS_ENV_SHAPE);

// People copy .env.example and leave `KEY=` lines; for these variables that means unset.
export const omitEmptyHeadlessVars = ({ env }: { env: NodeJS.ProcessEnv }): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(env).filter(
      ([name, value]) => !(HEADLESS_ENV_NAMES.includes(name) && value === ''),
    ),
  );

const expandHome = ({ dir }: { dir: string }): string => {
  if (dir === HOME_PREFIX) {
    return homedir();
  }

  return dir.startsWith(`${HOME_PREFIX}/`)
    ? path.join(homedir(), dir.slice(HOME_PREFIX.length))
    : dir;
};

const WorkspacesDirSchema = z
  .string()
  .default(DEFAULT_WORKSPACES_DIR)
  .transform((dir, ctx) => {
    const expanded = expandHome({ dir });

    if (!path.isAbsolute(expanded)) {
      ctx.addIssue({
        code: 'custom',
        message: 'FACTORY_WORKSPACES_DIR must be an absolute path, or start with ~/',
      });

      return z.NEVER;
    }

    return path.resolve(expanded);
  });

const HeadlessEnvSchema = z.object({
  GITHUB_APP_ID: z.coerce
    .number({ error: APP_ID_MESSAGE })
    .int(APP_ID_MESSAGE)
    .positive(APP_ID_MESSAGE),
  GITHUB_APP_PRIVATE_KEY_PATH: z.string({
    error: `GITHUB_APP_PRIVATE_KEY_PATH${REQUIRED_MESSAGE}`,
  }),
  FACTORY_ANTHROPIC_API_KEY: z.string({ error: `FACTORY_ANTHROPIC_API_KEY${REQUIRED_MESSAGE}` }),
  FACTORY_WORKSPACES_DIR: WorkspacesDirSchema,
});

export type HeadlessConfig = {
  appId: number;
  privateKeyPath: string;
  anthropicApiKey: string;
  workspacesDir: string;
};

export type HeadlessEnv = z.infer<z.ZodObject<typeof HEADLESS_ENV_SHAPE>> & {
  AGENT: string;
  GITHUB_WEBHOOK_SECRET?: string | undefined;
  FACTORY_GITHUB_OWNER?: string | undefined;
  FACTORY_API_TOKEN?: string | undefined;
};

const isHeadless = ({ env }: { env: HeadlessEnv }) => env.AGENT === HEADLESS_AGENT_NAME;

// The issues carry a variable name and a fixed message, never a value: the Anthropic key must
// not reach an error.
export const addHeadlessIssues = ({ env, ctx }: { env: HeadlessEnv; ctx: z.RefinementCtx }) => {
  if (!isHeadless({ env })) {
    return;
  }

  const result = HeadlessEnvSchema.safeParse(env);

  for (const issue of result.error?.issues ?? []) {
    ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  }

  // A secret or an owner set alone is already reported by the GitHub intake rule; only the
  // case where neither is set is left for this one.
  if (!env.GITHUB_WEBHOOK_SECRET && !env.FACTORY_GITHUB_OWNER) {
    for (const name of ['FACTORY_GITHUB_OWNER', 'GITHUB_WEBHOOK_SECRET']) {
      ctx.addIssue({ code: 'custom', path: [name], message: `${name}${REQUIRED_MESSAGE}` });
    }

    if (!env.FACTORY_API_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['FACTORY_API_TOKEN'],
        message: `FACTORY_API_TOKEN${REQUIRED_MESSAGE}`,
      });
    }
  }
};

export const headlessConfig = ({ env }: { env: HeadlessEnv }): HeadlessConfig | null => {
  if (!isHeadless({ env })) {
    return null;
  }

  const parsed = HeadlessEnvSchema.parse(env);

  return {
    appId: parsed.GITHUB_APP_ID,
    privateKeyPath: parsed.GITHUB_APP_PRIVATE_KEY_PATH,
    anthropicApiKey: parsed.FACTORY_ANTHROPIC_API_KEY,
    workspacesDir: parsed.FACTORY_WORKSPACES_DIR,
  };
};
