import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { join } from 'node:path';

import type { Knex } from 'knex';

import { createRunContainer } from '../adapters/docker/docker-adapter.ts';
import { createGateAdapter } from '../adapters/docker/gate-adapter.ts';
import { createDockerJanitor } from '../adapters/docker/docker-janitor-adapter.ts';
import { createGitAdapter } from '../adapters/git/git-adapter.ts';
import { createGithubApp } from '../adapters/github/github-app-adapter.ts';
import { readPrivateKey } from '../adapters/github/github-private-key.ts';
import { createHeadlessAgent } from '../adapters/headless-agent-adapter.ts';
import { createModelAccess } from '../adapters/model/model-access-adapter.ts';
import { createModelProxy, type ModelProxy } from '../adapters/model/model-proxy.ts';
import { createMountCheck } from '../adapters/docker/mount-check-adapter.ts';
import { createDockerRunner } from '../adapters/docker/network-commands.ts';
import { createDatabase } from '../adapters/postgres-adapter.ts';
import { createRunLog } from '../adapters/run-log-adapter.ts';
import { createSandbox } from '../adapters/sandbox-adapter.ts';
import { createSimulatedAgent } from '../adapters/simulated-agent-adapter.ts';
import { createLangfuseTracing } from '../adapters/tracing/langfuse-tracing-adapter.ts';
import { createNoTracing } from '../adapters/tracing/no-tracing-adapter.ts';
import { createWorkspaceAdapter } from '../adapters/workspace-adapter.ts';
import { API_PREFIX } from '../api-prefix.ts';
import { loadConfig } from '../config/index.ts';
import type { AppConfig } from '../config/index.ts';
import { assertWorkerCanTraceWhenTraceLinksAreSet } from '../config/tracing.ts';
import type { CodingAgent } from '../entities/coding-agent.ts';
import { workerIdOf } from './worker-id.ts';
import type { RunPorts } from '../entities/run-ports.ts';
import type { RunTracingPort } from '../entities/run-tracing.ts';
import type { Logger } from '../types.ts';

const INSTANCE_ID_LENGTH = 12;
const DATABASE_URL_UNREADABLE = 'DATABASE_URL is not a URL with a database name';
// The API's host guard accepts loopback names only, whatever address the API binds.
const RUN_LOG_LINK_HOST = 'localhost';

const consoleLogger: Logger = {
  info: (details, message) => console.log(message, JSON.stringify(details)),
  warn: (details, message) => console.warn(message, details),
  error: (details, message) => console.error(message, details),
};

export type HeadlessWiring = {
  ports: RunPorts;
  // Not started here: the headless worker starts it before its first claim and stops it last.
  proxy: ModelProxy;
  owner: string;
  secrets: string[];
};

export type WorkerRuntime = {
  config: AppConfig;
  db: Knex;
  agent: CodingAgent;
  workerId: string;
  logger: Logger;
  headless: HeadlessWiring | null;
};

type Wiring = { agent: CodingAgent; headless: HeadlessWiring | null };
type WiringInput = { config: AppConfig; workerId: string; instanceId: string };

// Which factory the containers belong to: the database name and the host, so two factories on one
// machine do not clean up after each other. Never the URL itself: it holds the password, and a
// URL that does not parse must not put it into an error either.
export const instanceIdOf = ({
  databaseUrl,
  hostname: host,
}: {
  databaseUrl: string;
  hostname: string;
}): string => {
  let databaseName: string;

  try {
    databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  } catch {
    throw new Error(DATABASE_URL_UNREADABLE);
  }

  return createHash('sha256')
    .update(`${databaseName}@${host}`)
    .digest('hex')
    .slice(0, INSTANCE_ID_LENGTH);
};

const tracingOf = ({ config }: { config: AppConfig }): RunTracingPort => {
  if (!config.tracing) {
    return createNoTracing();
  }

  return createLangfuseTracing({
    settings: config.tracing,
    logger: consoleLogger,
    runLogUrlOf: ({ runId }) =>
      `http://${RUN_LOG_LINK_HOST}:${config.apiPort}${API_PREFIX}/runs/${runId}/log`,
  });
};

// Everything here only builds objects: no container is started and no request is made until a
// run needs one.
const wireHeadless = ({ config, workerId, instanceId }: WiringInput): Wiring => {
  const { headless, github } = config;

  // loadConfig refuses AGENT=claude-headless without them; the check narrows the types.
  if (!headless || !github) {
    throw new Error('AGENT=claude-headless is missing its configuration');
  }
  assertWorkerCanTraceWhenTraceLinksAreSet({ config });

  const privateKeyPem = readPrivateKey({ path: headless.privateKeyPath });
  const runContainer = createRunContainer();
  // Run ids are unique only inside one database, so each database gets its own folder.
  const runsDir = join(headless.workspacesDir, instanceId);
  // The upstream is left to the proxy, which picks it from the credential's kind.
  const proxy = createModelProxy({
    credential: headless.credential,
    bindHost: headless.proxyBindHost,
    connectHost: headless.proxyConnectHost,
    logger: consoleLogger,
  });

  return {
    agent: createHeadlessAgent({
      runContainer,
      instanceId,
      workerId,
    }),
    headless: {
      ports: {
        workspace: createWorkspaceAdapter({ rootDir: runsDir }),
        sandbox: createSandbox({ runContainer, instanceId, workerId }),
        gate: createGateAdapter({
          runContainer,
          docker: createDockerRunner(),
          instanceId,
          workerId,
          modelUpstream: () => proxy.upstreamAddress(),
          // Under the workspaces directory: the one path the Docker VM is sure to see.
          hostsRoot: join(headless.workspacesDir, '.gates'),
        }),
        git: createGitAdapter(),
        github: createGithubApp({
          appId: String(headless.appId),
          privateKeyPem,
          fetch: globalThis.fetch,
        }),
        modelAccess: createModelAccess({ proxy, agentModel: headless.agentModel }),
        janitor: createDockerJanitor({ instanceId, logger: consoleLogger }),
        mountCheck: createMountCheck({
          workspacesDir: headless.workspacesDir,
          instanceId,
          workerId,
        }),
        log: { open: ({ path }) => createRunLog({ path }) },
        tracing: tracingOf({ config }),
      },
      proxy,
      owner: github.owner,
      // The PEM is one string, as the log scrubs it: its lines are not secrets on their own. The
      // credential is listed though the container never sees it, for anything that echoes it.
      secrets: [
        headless.credential.value,
        github.webhookSecret,
        privateKeyPem,
        ...(config.apiToken ? [config.apiToken] : []),
        // The public key is an identifier, not a secret.
        ...(config.tracing ? [config.tracing.secretKey] : []),
      ],
    },
  };
};

const WIRINGS: Record<AppConfig['agent'], (input: WiringInput) => Wiring> = {
  simulated: ({ config }) => ({
    agent: createSimulatedAgent({ stepDelayMs: config.simulatedStepDelayMs }),
    headless: null,
  }),
  'claude-headless': wireHeadless,
};

export const createWorkerRuntime = ({ env }: { env: NodeJS.ProcessEnv }): WorkerRuntime => {
  const config = loadConfig({ env });
  const workerId = workerIdOf({ prefix: config.workerId });
  const instanceId = instanceIdOf({ databaseUrl: config.databaseUrl, hostname: hostname() });
  // Before the pool exists: a worker that cannot start must not leave one open.
  const { agent, headless } = WIRINGS[config.agent]({ config, workerId, instanceId });

  return {
    config,
    db: createDatabase({ config }),
    agent,
    workerId,
    logger: consoleLogger,
    headless,
  };
};
