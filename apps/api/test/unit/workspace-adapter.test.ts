import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import { WORKSPACE_RETENTION_DAYS } from '../../src/entities/run-constants.ts';
import type { WorkspacePort } from '../../src/entities/workspace-port.ts';
import {
  PRIVATE_MODE,
  RUN_LOG,
  exists,
  modeOf,
  useWorkspaceFixture,
} from '../support/workspace-fixtures.ts';

const CONTROL_DIRECTORY = 'control';
const CONTROL_MODE = 0o755;
const RESTRICTIVE_UMASK = 0o077;

const workspace = useWorkspaceFixture();

describe('createWorkspaceAdapter.prepare', () => {
  it('returns the paths of the claim and creates only its directory and control/', async () => {
    const result = await workspace.adapter().prepare({ runId: 7, claimNumber: 2 });
    const claimDir = join(workspace.rootDir, 'run-7', 'claim-2');

    expect(result).toEqual({
      baseClonePath: join(claimDir, 'base'),
      sessionCheckoutPath: join(claimDir, 'session'),
      checkCheckoutPath: join(claimDir, 'checks'),
      publishPath: join(claimDir, 'publish'),
      controlPath: join(claimDir, CONTROL_DIRECTORY),
      logPath: join(workspace.rootDir, 'run-7', RUN_LOG),
    });
    expect(await readdir(join(workspace.rootDir, 'run-7'))).toEqual(['claim-2']);
    expect(await readdir(claimDir)).toEqual([CONTROL_DIRECTORY]);
  });

  it('shares one log between claims and keeps each claim in a directory of its own', async () => {
    const first = await workspace.adapter().prepare({ runId: 7, claimNumber: 1 });
    const second = await workspace.adapter().prepare({ runId: 7, claimNumber: 2 });

    expect(second.logPath).toBe(first.logPath);
    expect(second.sessionCheckoutPath).not.toBe(first.sessionCheckoutPath);
    expect((await readdir(join(workspace.rootDir, 'run-7'))).sort()).toEqual([
      'claim-1',
      'claim-2',
    ]);
  });

  it('creates control/ next to session/, not inside it, readable by the agent container', async () => {
    const { controlPath, sessionCheckoutPath } = await workspace
      .adapter()
      .prepare({ runId: 12, claimNumber: 1 });

    expect(dirname(controlPath)).toBe(dirname(sessionCheckoutPath));
    expect(controlPath.startsWith(`${sessionCheckoutPath}/`)).toBe(false);
    expect(await modeOf({ path: controlPath })).toBe(CONTROL_MODE);
  });

  it('keeps control/ at mode 0755 whatever the umask', async () => {
    const previous = process.umask(RESTRICTIVE_UMASK);

    try {
      const { controlPath } = await workspace.adapter().prepare({ runId: 12, claimNumber: 1 });

      expect(await modeOf({ path: controlPath })).toBe(CONTROL_MODE);
    } finally {
      process.umask(previous);
    }
  });

  it('creates the root, the run directory and the claim directory owner-only', async () => {
    await workspace.adapter().prepare({ runId: 12, claimNumber: 3 });

    expect(await modeOf({ path: workspace.rootDir })).toBe(PRIVATE_MODE);
    expect(await modeOf({ path: join(workspace.rootDir, 'run-12') })).toBe(PRIVATE_MODE);
    expect(await modeOf({ path: join(workspace.rootDir, 'run-12', 'claim-3') })).toBe(PRIVATE_MODE);
  });

  it('can prepare the same claim twice', async () => {
    await workspace.adapter().prepare({ runId: 12, claimNumber: 1 });

    await expect(workspace.adapter().prepare({ runId: 12, claimNumber: 1 })).resolves.toMatchObject(
      {
        sessionCheckoutPath: join(workspace.rootDir, 'run-12', 'claim-1', 'session'),
      },
    );
  });
});

describe('createWorkspaceAdapter.remove', () => {
  it('deletes every claim directory but keeps the run directory and its log', async () => {
    const dir = await workspace.seedRun({ name: 'run-5', claims: 3 });

    await workspace.adapter().remove({ runId: 5 });

    expect(await readdir(dir)).toEqual([RUN_LOG]);
  });

  it('is not an error when nothing was ever created', async () => {
    await expect(workspace.adapter().remove({ runId: 5 })).resolves.toBeUndefined();
    await mkdir(join(workspace.rootDir, 'run-6'), { recursive: true });
    await expect(workspace.adapter().remove({ runId: 6 })).resolves.toBeUndefined();
  });
});

describe('createWorkspaceAdapter', () => {
  it('is assignable to WorkspacePort', () => {
    const port: WorkspacePort = workspace.adapter();

    expect(Object.keys(port).sort()).toEqual([
      'prepare',
      'remove',
      'removeForTicketRuns',
      'removeOlderThan',
      'resetCheckout',
    ]);
  });

  it('refuses an invalid run id in prepare and remove', async () => {
    await expect(workspace.adapter().prepare({ runId: -1, claimNumber: 1 })).rejects.toThrow();
    await expect(workspace.adapter().remove({ runId: Number.NaN })).rejects.toThrow();
    expect(await exists({ path: workspace.rootDir })).toBe(false);
  });

  it('uses the real clock when none is given', async () => {
    const real = createWorkspaceAdapter({ rootDir: workspace.rootDir });
    const fresh = join(workspace.rootDir, 'run-1');

    await mkdir(fresh, { recursive: true });

    expect(await real.removeOlderThan({ days: WORKSPACE_RETENTION_DAYS })).toBe(0);
    expect(await exists({ path: fresh })).toBe(true);
  });
});
