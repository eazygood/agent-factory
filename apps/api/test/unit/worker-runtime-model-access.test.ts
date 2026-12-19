import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as HeadlessAgentAdapter from '../../src/adapters/headless-agent-adapter.ts';
import type * as ModelProxyModule from '../../src/adapters/model/model-proxy.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { createWorkerRuntime } from '../../src/worker/worker-runtime.ts';
import type { HeadlessWiring, WorkerRuntime } from '../../src/worker/worker-runtime.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { ANTHROPIC_KEY, HEADLESS_ENV, OPENROUTER_KEY } from '../support/headless-env.ts';

const factoryCalls = vi.hoisted(() => ({ proxy: [] as object[], agent: [] as object[] }));

// The spies pass every call through: they only record what the runtime handed the factories.
vi.mock('../../src/adapters/model/model-proxy.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof ModelProxyModule>();

  return {
    ...actual,
    createModelProxy: (input: Parameters<typeof actual.createModelProxy>[0]) => {
      factoryCalls.proxy.push(input);

      return actual.createModelProxy(input);
    },
  };
});

vi.mock('../../src/adapters/headless-agent-adapter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof HeadlessAgentAdapter>();

  return {
    ...actual,
    createHeadlessAgent: (input: Parameters<typeof actual.createHeadlessAgent>[0]) => {
      factoryCalls.agent.push(input);

      return actual.createHeadlessAgent(input);
    },
  };
});

const RUN_ID = 5;
const OTHER_RUN_ID = 6;
const MODEL = 'claude-sonnet-5-5';
const OPEN_ARGS = { allowanceUsd: 1, onUsage: vi.fn(), onCall: vi.fn() };
// The agent's entry stays the same whatever the proxy's connect host is.
const HOSTS = ['host.docker.internal:host-gateway'];
const AGENT_FACTORY_KEYS = ['addHosts', 'instanceId', 'runContainer', 'workerId'];
const OPENROUTER_ENV = {
  FACTORY_ANTHROPIC_API_KEY: undefined,
  FACTORY_OPENROUTER_API_KEY: OPENROUTER_KEY,
};

describe('createWorkerRuntime, model access', () => {
  let keyDirectory: string;
  let keyPath: string;
  const runtimes: WorkerRuntime[] = [];

  const headlessOf = ({ env }: { env: NodeJS.ProcessEnv }): HeadlessWiring => {
    const runtime = createWorkerRuntime({
      env: { ...HEADLESS_ENV, GITHUB_APP_PRIVATE_KEY_PATH: keyPath, ...env },
    });

    runtimes.push(runtime);

    if (runtime.headless === null) {
      throw new Error('The runtime has no headless wiring');
    }

    return runtime.headless;
  };

  const openSession = async ({ env = {} }: { env?: NodeJS.ProcessEnv } = {}) => {
    const { ports, proxy } = headlessOf({ env });

    await proxy.start();

    return {
      access: ports.modelAccess,
      opened: ports.modelAccess.open({ runId: RUN_ID, ...OPEN_ARGS }),
    };
  };

  beforeEach(() => {
    keyDirectory = mkdtempSync(join(tmpdir(), 'worker-runtime-model-'));
    keyPath = join(keyDirectory, 'app.pem');
    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
    factoryCalls.proxy.length = 0;
    factoryCalls.agent.length = 0;
  });

  afterEach(async () => {
    for (const { headless, db } of runtimes.splice(0)) {
      await headless?.proxy.stop();
      await db.destroy();
    }

    rmSync(keyDirectory, { recursive: true, force: true });
  });

  it('hands the container the proxy stand-in and its address, never the real key', async () => {
    const { opened } = await openSession();
    const [standIn] = opened.secrets;

    expect(opened.billing).toBe('api_key');
    expect(opened.secrets).toHaveLength(1);
    expect(standIn).not.toBe(ANTHROPIC_KEY);
    expect(opened.env).toMatchObject({
      ANTHROPIC_API_KEY: standIn,
      ANTHROPIC_BASE_URL: expect.stringMatching(/^http:\/\/host\.docker\.internal:\d+$/) as unknown,
    });
    expect(JSON.stringify(opened)).not.toContain(ANTHROPIC_KEY);
  });

  it('for an OpenRouter key sends the stand-in as the auth token and still never the key', async () => {
    const { opened } = await openSession({ env: OPENROUTER_ENV });

    expect(opened.env).toMatchObject({
      ANTHROPIC_AUTH_TOKEN: opened.secrets[0],
      ANTHROPIC_API_KEY: '',
    });
    expect(JSON.stringify(opened)).not.toContain(OPENROUTER_KEY);
  });

  it('closes a session with its totals, refuses a second open, and refuses a close with no session', async () => {
    const { access } = await openSession();

    expect(() => access.open({ runId: RUN_ID, ...OPEN_ARGS })).toThrow(/already open/i);
    expect(await access.close({ runId: RUN_ID })).toEqual({ usage: EMPTY_USAGE, refusal: null });
    await expect(access.close({ runId: OTHER_RUN_ID })).rejects.toThrow(/no open session/i);
  });

  it('does not bind the proxy while building the runtime', () => {
    const { ports } = headlessOf({ env: {} });

    expect(() => ports.modelAccess.open({ runId: RUN_ID, ...OPEN_ARGS })).toThrow(/not started/i);
  });

  it('FACTORY_AGENT_MODEL=claude-sonnet-5-5 puts ANTHROPIC_MODEL=claude-sonnet-5-5 in the open() env', async () => {
    const { opened } = await openSession({ env: { FACTORY_AGENT_MODEL: MODEL } });

    expect(opened.env.ANTHROPIC_MODEL).toBe(MODEL);
    expect(opened.env.ANTHROPIC_BASE_URL).toBeDefined();
  });

  it('unset or blank FACTORY_AGENT_MODEL leaves ANTHROPIC_MODEL out', async () => {
    const unset = await openSession();
    const blank = await openSession({ env: { FACTORY_AGENT_MODEL: '' } });

    expect(unset.opened.env).not.toHaveProperty('ANTHROPIC_MODEL');
    expect(blank.opened.env).not.toHaveProperty('ANTHROPIC_MODEL');
  });

  it('secrets include the credential value', () => {
    expect(headlessOf({ env: {} }).secrets).toContain(ANTHROPIC_KEY);
    expect(headlessOf({ env: OPENROUTER_ENV }).secrets).toContain(OPENROUTER_KEY);
  });

  it('the agent is built without a key', () => {
    headlessOf({ env: {} });

    expect(factoryCalls.agent).toHaveLength(1);
    expect(Object.keys(factoryCalls.agent[0] ?? {}).sort()).toEqual(AGENT_FACTORY_KEYS);
    expect(JSON.stringify(factoryCalls.agent)).not.toContain(ANTHROPIC_KEY);
  });

  it('builds the proxy from the credential and the two hosts, and never passes an upstream', () => {
    headlessOf({ env: {} });
    headlessOf({
      env: {
        ...OPENROUTER_ENV,
        FACTORY_MODEL_PROXY_BIND_HOST: '127.0.0.2',
        FACTORY_MODEL_PROXY_CONNECT_HOST: 'gateway.internal',
      },
    });

    const [anthropic, openrouter] = factoryCalls.proxy;

    expect(factoryCalls.proxy).toHaveLength(2);
    expect(factoryCalls.agent).toMatchObject([{ addHosts: HOSTS }, { addHosts: HOSTS }]);
    expect(anthropic).toMatchObject({
      credential: { kind: 'api_key', value: ANTHROPIC_KEY },
      bindHost: '127.0.0.1',
      connectHost: 'host.docker.internal',
    });
    expect(openrouter).toMatchObject({
      credential: { kind: 'openrouter', value: OPENROUTER_KEY },
      bindHost: '127.0.0.2',
      connectHost: 'gateway.internal',
    });

    for (const options of factoryCalls.proxy) {
      expect(options).not.toHaveProperty('upstreamUrl');
      expect(options).not.toHaveProperty('port');
    }
  });
});
