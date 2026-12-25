import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as ChildProcess from 'node:child_process';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWorkerRuntime } from '../../src/worker/worker-runtime.ts';
import type { WorkerRuntime } from '../../src/worker/worker-runtime.ts';
import { TEST_API_TOKEN } from '../support/api-token.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { ANTHROPIC_KEY, HEADLESS_ENV } from '../support/headless-env.ts';

const spawnCalls = vi.hoisted(() => ({ spawn: 0, execFile: 0 }));

// Construction must not start docker: the spies count every child process the adapters start.
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();

  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) => {
      spawnCalls.spawn += 1;

      return actual.spawn(...args);
    },
    execFile: (...args: Parameters<typeof actual.execFile>) => {
      spawnCalls.execFile += 1;

      return (actual.execFile as (...inner: unknown[]) => unknown)(...args);
    },
  };
});

const KEY_MESSAGE = 'Could not read the file named by GITHUB_APP_PRIVATE_KEY_PATH';
const PORT_NAMES = [
  'workspace',
  'sandbox',
  'gate',
  'git',
  'github',
  'modelAccess',
  'janitor',
  'mountCheck',
  'log',
  'tracing',
];

describe('createWorkerRuntime', () => {
  let keyDirectory: string;
  let keyPath: string;
  const runtimes: WorkerRuntime[] = [];

  const create = ({ env }: { env: NodeJS.ProcessEnv }) => {
    const runtime = createWorkerRuntime({ env });

    runtimes.push(runtime);

    return runtime;
  };

  const headlessEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
    ...HEADLESS_ENV,
    GITHUB_APP_PRIVATE_KEY_PATH: keyPath,
    ...overrides,
  });

  beforeEach(() => {
    keyDirectory = mkdtempSync(join(tmpdir(), 'worker-runtime-'));
    keyPath = join(keyDirectory, 'app.pem');
    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
    spawnCalls.spawn = 0;
    spawnCalls.execFile = 0;
  });

  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map(({ db }) => db.destroy()));
    rmSync(keyDirectory, { recursive: true, force: true });
  });

  it('returns headless: null for AGENT=simulated and never reads a key file', () => {
    const runtime = create({
      env: { AGENT: 'simulated', GITHUB_APP_PRIVATE_KEY_PATH: join(keyDirectory, 'missing.pem') },
    });

    expect(runtime.headless).toBeNull();
    expect(runtime.agent.name).toBe('simulated');
  });

  it('wires the headless agent and all ten ports for AGENT=claude-headless', () => {
    const runtime = create({ env: headlessEnv() });

    expect(runtime.agent).toMatchObject({ name: 'claude-headless', simulated: false });
    expect(Object.keys(runtime.headless?.ports ?? {}).sort()).toEqual([...PORT_NAMES].sort());
    expect(runtime.headless?.ports.workspace).toMatchObject({
      prepare: expect.any(Function) as unknown,
      removeOlderThan: expect.any(Function) as unknown,
      remove: expect.any(Function) as unknown,
    });
  });

  it('gives the owner as config lowercases it', () => {
    expect(create({ env: headlessEnv() }).headless?.owner).toBe('factory-owner');
  });

  it('lists the Anthropic key, the webhook secret, the whole PEM and the API token as secrets', () => {
    const secrets = create({ env: headlessEnv() }).headless?.secrets;

    expect(secrets).toEqual(
      expect.arrayContaining([
        ANTHROPIC_KEY,
        HEADLESS_ENV.GITHUB_WEBHOOK_SECRET,
        TEST_PRIVATE_KEY_PEM,
        TEST_API_TOKEN,
      ]),
    );
    expect(secrets).toHaveLength(4);
  });

  it('opens no docker process and no network connection while building the runtime', () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal('fetch', fetchSpy);
    create({ env: headlessEnv() });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(spawnCalls).toEqual({ spawn: 0, execFile: 0 });
  });

  it('fails at startup with a fixed message that names the variable, for an unreadable key path', () => {
    const missing = join(keyDirectory, 'missing.pem');
    let message = '';

    try {
      create({ env: headlessEnv({ GITHUB_APP_PRIVATE_KEY_PATH: missing }) });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toBe(KEY_MESSAGE);
    expect(message).not.toContain('ENOENT');
    expect(message).not.toContain(ANTHROPIC_KEY);
    expect(message).not.toContain('PRIVATE KEY');
  });

  it('does not echo the key file content when the path is a directory', () => {
    expect(() =>
      create({ env: headlessEnv({ GITHUB_APP_PRIVATE_KEY_PATH: keyDirectory }) }),
    ).toThrow(new Error(KEY_MESSAGE));
  });
});
