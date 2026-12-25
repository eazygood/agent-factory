import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { loadConfig } from '../config/index.ts';
import {
  allowedHostsLine,
  HOST_ARGS_SHAPE,
  HOST_CHANGE_FLAGS,
  HOST_FLAG_OPTIONS,
  hostRequestFrom,
} from './host-flags.ts';
import { configureRepo, type RepoConfig, type RepoConfigRequest } from './repo-config-client.ts';

const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/;
const NO_SENDERS = '(none)';
const MISSING_API_TOKEN_MESSAGE = 'FACTORY_API_TOKEN is not set';
const DEFAULT_BUDGET_FLAG = 'default';
const BUDGET_AMOUNT_PATTERN = /^\d+(\.\d+)?$/;
const BUDGET_FLAG_MESSAGE = `Expected an amount such as 2.50, or ${DEFAULT_BUDGET_FLAG}`;
const DEFAULT_SUFFIX = ' (default)';
const CHANGE_FLAGS = [
  'allow',
  'disallow',
  'checks-file',
  'run-cap',
  'monthly-budget',
  ...HOST_CHANGE_FLAGS,
] as const;
const MONEY_LOCALE = 'en-US';

// Only the shape is checked here; the API owns the range and the cents, so the limits live once.
const BudgetFlagSchema = z.union(
  [
    z.literal(DEFAULT_BUDGET_FLAG).transform(() => null),
    z.string().regex(BUDGET_AMOUNT_PATTERN).transform(Number),
  ],
  { error: BUDGET_FLAG_MESSAGE },
);

const ArgsSchema = z
  .object({
    repo: z
      .string({ error: 'Expected --repo owner/name' })
      .regex(REPO_PATTERN, 'Expected owner/name'),
    allow: z.array(z.string()).optional(),
    disallow: z.array(z.string()).optional(),
    'checks-file': z.string().min(1).optional(),
    'run-cap': BudgetFlagSchema.optional(),
    'monthly-budget': BudgetFlagSchema.optional(),
    ...HOST_ARGS_SHAPE,
  })
  .refine((args) => CHANGE_FLAGS.some((flag) => args[flag] !== undefined), {
    message:
      'Nothing to configure: pass --allow, --disallow, --allow-host, --disallow-host, --checks-file, --run-cap or --monthly-budget',
  });

type Output = { log: (line: string) => void; error: (line: string) => void };

const parseCliArgs = ({ argv }: { argv: string[] }) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: 'string' },
      allow: { type: 'string', multiple: true },
      disallow: { type: 'string', multiple: true },
      'checks-file': { type: 'string' },
      'run-cap': { type: 'string' },
      'monthly-budget': { type: 'string' },
      ...HOST_FLAG_OPTIONS,
    },
  });

  return ArgsSchema.parse(values);
};

// The messages name the file and nothing from it: JSON.parse quotes the text it chokes on.
// pnpm runs the script inside apps/api, so a relative path is read from where the user typed it.
const readChecks = async ({ file }: { file: string }): Promise<unknown> => {
  const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
  const text = await readFile(path, 'utf8').catch(() => {
    throw new Error(`Cannot read the checks file ${path}`);
  });

  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`The checks file ${path} is not valid JSON`);
  }
};

const budgetLine = ({
  label,
  amount,
  currency,
  isDefault,
}: {
  label: string;
  amount: number;
  currency: string;
  isDefault: boolean;
}): string => {
  const money = new Intl.NumberFormat(MONEY_LOCALE, { style: 'currency', currency }).format(amount);

  return `${label}: ${money}${isDefault ? DEFAULT_SUFFIX : ''}`;
};

const printConfig = ({ config, output }: { config: RepoConfig; output: Output }) => {
  output.log(`Allowed senders: ${config.allowedSenders.join(', ') || NO_SENDERS}`);
  output.log(allowedHostsLine({ hosts: config.allowedHosts }));

  for (const { name, command } of config.checks) {
    output.log(`Check ${name}: ${command}`);
  }

  const { currency } = config;

  output.log(
    budgetLine({
      label: 'Run cap',
      amount: config.runCap,
      currency,
      isDefault: config.runCapIsDefault,
    }),
  );
  output.log(
    budgetLine({
      label: 'Monthly budget',
      amount: config.monthlyBudget,
      currency,
      isDefault: config.monthlyBudgetIsDefault,
    }),
  );
};

const messageOf = ({ error }: { error: unknown }): string => {
  if (error instanceof z.ZodError) return z.prettifyError(error);

  return error instanceof Error ? error.message : String(error);
};

// Returns the exit code instead of exiting, so a test can drive it against a listening app.
export const runConfigureRepo = async ({
  argv,
  env,
  output,
}: {
  argv: string[];
  env: NodeJS.ProcessEnv;
  output: Output;
}): Promise<number> => {
  try {
    const args = parseCliArgs({ argv });
    const checksFile = args['checks-file'];
    const request: RepoConfigRequest = {
      allow: args.allow,
      disallow: args.disallow,
      ...hostRequestFrom(args),
      ...(checksFile !== undefined && { checks: await readChecks({ file: checksFile }) }),
      runCap: args['run-cap'],
      monthlyBudget: args['monthly-budget'],
    };
    const { apiHost, apiPort, apiToken } = loadConfig({ env });

    if (apiToken === null) throw new Error(MISSING_API_TOKEN_MESSAGE);

    const config = await configureRepo({
      apiUrl: `http://${apiHost}:${apiPort}/api`,
      apiToken,
      repo: args.repo,
      request,
    });

    printConfig({ config, output });

    return 0;
  } catch (error) {
    output.error(messageOf({ error }));

    return 1;
  }
};

if (import.meta.main) {
  process.exitCode = await runConfigureRepo({
    argv: process.argv.slice(2),
    env: process.env,
    output: console,
  });
}
