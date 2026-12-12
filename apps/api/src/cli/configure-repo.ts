import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { loadConfig } from '../config/index.ts';
import { configureRepo, type RepoConfig, type RepoConfigRequest } from './repo-config-client.ts';

const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/;
const NO_SENDERS = '(none)';
const MISSING_API_TOKEN_MESSAGE = 'FACTORY_API_TOKEN is not set';

const ArgsSchema = z
  .object({
    repo: z
      .string({ error: 'Expected --repo owner/name' })
      .regex(REPO_PATTERN, 'Expected owner/name'),
    allow: z.array(z.string()).optional(),
    disallow: z.array(z.string()).optional(),
    'checks-file': z.string().min(1).optional(),
  })
  .refine(
    (args) =>
      args.allow !== undefined || args.disallow !== undefined || args['checks-file'] !== undefined,
    { message: 'Nothing to configure: pass --allow, --disallow or --checks-file' },
  );

type Output = { log: (line: string) => void; error: (line: string) => void };

const parseCliArgs = ({ argv }: { argv: string[] }) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: 'string' },
      allow: { type: 'string', multiple: true },
      disallow: { type: 'string', multiple: true },
      'checks-file': { type: 'string' },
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

const printConfig = ({ config, output }: { config: RepoConfig; output: Output }) => {
  output.log(`Allowed senders: ${config.allowedSenders.join(', ') || NO_SENDERS}`);

  for (const { name, command } of config.checks) {
    output.log(`Check ${name}: ${command}`);
  }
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
      ...(checksFile !== undefined && { checks: await readChecks({ file: checksFile }) }),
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
