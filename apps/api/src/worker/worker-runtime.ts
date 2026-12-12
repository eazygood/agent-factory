import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { Knex } from 'knex';

import { createRunContainer } from '../adapters/docker-adapter.ts';
import { createGitAdapter } from '../adapters/git/git-adapter.ts';
import { createGithubApp } from '../adapters/github/github-app-adapter.ts';
import { createHeadlessAgent } from '../adapters/headless-agent-adapter.ts';
import { createDatabase } from '../adapters/postgres-adapter.ts';
import { createRunLog } from '../adapters/run-log-adapter.ts';
import { createSandbox } from '../adapters/sandbox-adapter.ts';
import { createSimulatedAgent } from '../adapters/simulated-agent-adapter.ts';
import { createWorkspaceAdapter } from '../adapters/workspace-adapter.ts';
import { loadConfig } from '../config/index.ts';
import type { AppConfig } from '../config/index.ts';
import type { CodingAgent } from '../entities/coding-agent.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import type { Logger } from '../types.ts';

const WORKER_ID_RANDOM_BYTES = 2;
// Fixed on purpose: the OS error can quote the path, and the file holds a secret.
const PRIVATE_KEY_UNREADABLE = 'Could not read the file named by GITHUB_APP_PRIVATE_KEY_PATH';

const consoleLogger: Logger = {
  info: (details, message) => console.log(message, JSON.stringify(details)),
  warn: (details, message) => console.warn(message, details),
  error: (details, message) => console.error(message, details),
};

export type HeadlessWiring = { ports: RunPorts; owner: string; secrets: string[] };

export type WorkerRuntime = {
  config: AppConfig;
  db: Knex;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
  headless: HeadlessWiring | null;
};

type Wiring = { agent: CodingAgent; headless: HeadlessWiring | null };

const readPrivateKey = ({ path }: { path: string }): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    throw new Error(PRIVATE_KEY_UNREADABLE);
  }
};

// Everything here only builds objects: no container is started and no request is made until a
// run needs one.
const wireHeadless = ({ config }: { config: AppConfig }): Wiring => {
  const { headless, github } = config;

  // loadConfig refuses AGENT=claude-headless without them; the check narrows the types.
  if (!headless || !github) {
    throw new Error('AGENT=claude-headless is missing its configuration');
  }

  const privateKeyPem = readPrivateKey({ path: headless.privateKeyPath });
  const runContainer = createRunContainer();

  return {
    agent: createHeadlessAgent({ runContainer, apiKey: headless.anthropicApiKey }),
    headless: {
      ports: {
        workspace: createWorkspaceAdapter({ rootDir: headless.workspacesDir }),
        sandbox: createSandbox({ runContainer }),
        git: createGitAdapter(),
        github: createGithubApp({
          appId: String(headless.appId),
          privateKeyPem,
          fetch: globalThis.fetch,
        }),
        log: { open: ({ path }) => createRunLog({ path }) },
      },
      owner: github.owner,
      // The PEM is one string, as the log scrubs it: its lines are not secrets on their own.
      secrets: [
        headless.anthropicApiKey,
        github.webhookSecret,
        privateKeyPem,
        ...(config.apiToken ? [config.apiToken] : []),
      ],
    },
  };
};

const WIRINGS: Record<AppConfig['agent'], (input: { config: AppConfig }) => Wiring> = {
  simulated: ({ config }) => ({
    agent: createSimulatedAgent({ stepDelayMs: config.simulatedStepDelayMs }),
    headless: null,
  }),
  'claude-headless': wireHeadless,
};

export const createWorkerRuntime = ({ env }: { env: NodeJS.ProcessEnv }): WorkerRuntime => {
  const config = loadConfig({ env });
  // Before the pool exists: a worker that cannot start must not leave one open.
  const { agent, headless } = WIRINGS[config.agent]({ config });

  return {
    config,
    db: createDatabase({ config }),
    agent,
    workerId: config.workerId ?? `worker-${randomBytes(WORKER_ID_RANDOM_BYTES).toString('hex')}`,
    logger: consoleLogger,
    headless,
  };
};
