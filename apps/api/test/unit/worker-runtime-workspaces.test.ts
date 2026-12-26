import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type * as WorkspaceAdapterModule from '../../src/adapters/workspace-adapter.ts';
import { createWorkerRuntime, instanceIdOf } from '../../src/worker/worker-runtime.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { HEADLESS_ENV } from '../support/headless-env.ts';

const rootDirs = vi.hoisted(() => [] as string[]);

vi.mock('../../src/adapters/workspace-adapter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof WorkspaceAdapterModule>();

  return {
    createWorkspaceAdapter: (input: Parameters<typeof actual.createWorkspaceAdapter>[0]) => {
      rootDirs.push(input.rootDir);

      return actual.createWorkspaceAdapter(input);
    },
  };
});

describe('createWorkerRuntime, the workspaces', () => {
  // Run ids are unique only inside one database, so each needs a directory of its own.
  it("keeps run directories under the instance's own folder", async () => {
    const keyDirectory = mkdtempSync(join(tmpdir(), 'worker-runtime-workspaces-'));
    const keyPath = join(keyDirectory, 'app.pem');

    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
    const { config, db } = createWorkerRuntime({
      env: { ...HEADLESS_ENV, GITHUB_APP_PRIVATE_KEY_PATH: keyPath },
    });

    try {
      const instanceId = instanceIdOf({ databaseUrl: config.databaseUrl, hostname: hostname() });

      expect(rootDirs).toEqual([join(config.headless?.workspacesDir ?? '', instanceId)]);
    } finally {
      await db.destroy();
      rmSync(keyDirectory, { recursive: true, force: true });
    }
  });
});
