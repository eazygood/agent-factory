import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type * as GateAdapterModule from '../../src/adapters/docker/gate-adapter.ts';
import { createWorkerRuntime } from '../../src/worker/worker-runtime.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { HEADLESS_ENV } from '../support/headless-env.ts';

const gateInputs = vi.hoisted(() => [] as { modelUpstream: () => string; hostsRoot: string }[]);

// The spy passes the call through: it only records what the runtime handed the factory.
vi.mock('../../src/adapters/docker/gate-adapter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof GateAdapterModule>();

  return {
    ...actual,
    createGateAdapter: (input: Parameters<typeof actual.createGateAdapter>[0]) => {
      gateInputs.push(input);

      return actual.createGateAdapter(input);
    },
  };
});

describe('createWorkerRuntime, the gate', () => {
  it('gives the gate the address of the proxy once it is started', async () => {
    const keyDirectory = mkdtempSync(join(tmpdir(), 'worker-runtime-gate-'));
    const keyPath = join(keyDirectory, 'app.pem');

    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
    const { headless, db } = createWorkerRuntime({
      env: { ...HEADLESS_ENV, GITHUB_APP_PRIVATE_KEY_PATH: keyPath },
    });

    try {
      const [gate] = gateInputs;

      expect(() => gate?.modelUpstream()).toThrow(/not started/);
      await headless?.proxy.start();
      expect(gate?.modelUpstream()).toMatch(/^host\.docker\.internal:\d+$/);
      expect(gate?.hostsRoot).toMatch(/\.gates$/);
    } finally {
      await headless?.proxy.stop();
      await db.destroy();
      rmSync(keyDirectory, { recursive: true, force: true });
    }
  });
});
