import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createWorkerRuntime } from '../../src/worker/worker-runtime.ts';
import type { HeadlessWiring, WorkerRuntime } from '../../src/worker/worker-runtime.ts';
import { startFakeLangfuse, type FakeLangfuse } from '../support/fake-langfuse.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { HEADLESS_ENV } from '../support/headless-env.ts';
import { claimFacts } from '../support/trace-capture.ts';

const SECRET_KEY = 'sk-lf-test-secret-do-not-echo';
const TRACE_ID_FORMAT = /^[0-9a-f]{32}$/;
const API_PORT = '4321';
const RUN_ID = 42;
const KEYS_NEEDED_FOR_LINKS_MESSAGE =
  'LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are required when LANGFUSE_BASE_URL and LANGFUSE_PROJECT_ID are set';
const TRACE_LINKS_ONLY_ENV = {
  LANGFUSE_BASE_URL: 'http://localhost:3100',
  LANGFUSE_PROJECT_ID: 'project-1',
};
const LANGFUSE_ENV = {
  LANGFUSE_BASE_URL: 'http://localhost:3100',
  LANGFUSE_PUBLIC_KEY: 'pk-lf-test-public',
  LANGFUSE_SECRET_KEY: SECRET_KEY,
};

describe('createWorkerRuntime, tracing', () => {
  let keyDirectory: string;
  let keyPath: string;
  const runtimes: WorkerRuntime[] = [];
  const servers: FakeLangfuse[] = [];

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

  beforeEach(() => {
    keyDirectory = mkdtempSync(join(tmpdir(), 'worker-runtime-tracing-'));
    keyPath = join(keyDirectory, 'app.pem');
    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
  });

  afterEach(async () => {
    for (const { headless, db } of runtimes.splice(0)) {
      await headless?.ports.tracing.shutdown();
      await headless?.proxy.stop();
      await db.destroy();
    }

    await Promise.all(servers.splice(0).map((server) => server.close()));
    rmSync(keyDirectory, { recursive: true, force: true });
  });

  it('a headless worker without Langfuse gets a tracer that hands out no trace id', () => {
    const { ports } = headlessOf({ env: {} });

    expect(ports.tracing.newTraceId()).toBeNull();
  });

  it('a headless worker with Langfuse gets one that does', () => {
    const { ports } = headlessOf({ env: LANGFUSE_ENV });

    expect(ports.tracing.newTraceId()).toMatch(TRACE_ID_FORMAT);
  });

  it('the Langfuse secret key is one of the secrets the run log scrubs', () => {
    expect(headlessOf({ env: LANGFUSE_ENV }).secrets).toContain(SECRET_KEY);
    expect(headlessOf({ env: {} }).secrets).not.toContain(SECRET_KEY);
  });

  it('a headless worker with trace links but no Langfuse keys refuses to start', () => {
    expect(() => headlessOf({ env: TRACE_LINKS_ONLY_ENV })).toThrow(
      new Error(KEYS_NEEDED_FOR_LINKS_MESSAGE),
    );
  });

  it('a headless worker with trace links and the Langfuse keys starts', () => {
    expect(() => headlessOf({ env: { ...LANGFUSE_ENV, ...TRACE_LINKS_ONLY_ENV } })).not.toThrow();
  });

  it('a simulated worker does not trace, so trace links alone do not stop it', () => {
    const runtime = createWorkerRuntime({ env: { AGENT: 'simulated', ...TRACE_LINKS_ONLY_ENV } });

    runtimes.push(runtime);
    expect(runtime.headless).toBeNull();
  });

  it('a trace links its run log through localhost and the API port, whatever host the API binds', async () => {
    const server = await startFakeLangfuse({ behavior: 'accept' });

    servers.push(server);

    const { ports } = headlessOf({
      env: {
        ...LANGFUSE_ENV,
        LANGFUSE_BASE_URL: server.url,
        API_HOST: '0.0.0.0',
        API_PORT,
      },
    });
    const claim = ports.tracing.startClaim({
      claim: claimFacts({ traceId: ports.tracing.newTraceId() ?? '' }),
    });

    claim.end({ status: 'succeeded', pullRequest: null, usage: null, usageState: null });
    await ports.tracing.shutdown();

    const exported = server.seen.map(({ body }) => body.toString('latin1')).join('');

    expect(exported).toContain(`http://localhost:${API_PORT}/api/runs/${RUN_ID}/log`);
  });
});
