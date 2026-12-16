import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import { WORKSPACE_RETENTION_DAYS } from '../../src/entities/run-constants.ts';
import type { WorkspacePort } from '../../src/entities/run-ports.ts';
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
  it('returns the repo, publish, log and control paths of the run and creates only its directory and control/', async () => {
    const result = await workspace.adapter().prepare({ runId: 12 });

    expect(result).toEqual({
      repoPath: join(workspace.rootDir, 'run-12', 'repo'),
      publishPath: join(workspace.rootDir, 'run-12', 'publish'),
      logPath: join(workspace.rootDir, 'run-12', RUN_LOG),
      controlPath: join(workspace.rootDir, 'run-12', CONTROL_DIRECTORY),
    });
    expect(await readdir(join(workspace.rootDir, 'run-12'))).toEqual([CONTROL_DIRECTORY]);
  });

  it('creates control/ next to repo/, not inside it, readable by the agent container', async () => {
    const { controlPath, repoPath } = await workspace.adapter().prepare({ runId: 12 });

    expect(dirname(controlPath)).toBe(dirname(repoPath));
    expect(controlPath.startsWith(`${repoPath}/`)).toBe(false);
    expect(await modeOf({ path: controlPath })).toBe(CONTROL_MODE);
  });

  it('keeps control/ at mode 0755 whatever the umask', async () => {
    const previous = process.umask(RESTRICTIVE_UMASK);

    try {
      const { controlPath } = await workspace.adapter().prepare({ runId: 12 });

      expect(await modeOf({ path: controlPath })).toBe(CONTROL_MODE);
    } finally {
      process.umask(previous);
    }
  });

  it('creates the root and the run directory owner-only', async () => {
    await workspace.adapter().prepare({ runId: 12 });

    expect(await modeOf({ path: workspace.rootDir })).toBe(PRIVATE_MODE);
    expect(await modeOf({ path: join(workspace.rootDir, 'run-12') })).toBe(PRIVATE_MODE);
  });

  it('can prepare the same run twice', async () => {
    await workspace.adapter().prepare({ runId: 12 });

    await expect(workspace.adapter().prepare({ runId: 12 })).resolves.toMatchObject({
      repoPath: join(workspace.rootDir, 'run-12', 'repo'),
    });
  });
});

describe('createWorkspaceAdapter.remove', () => {
  it('deletes the checkout and the publish clone but keeps the run directory and its log', async () => {
    const dir = await workspace.seedRun({ name: 'run-5' });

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
    ]);
  });

  it('refuses an invalid run id in prepare and remove', async () => {
    await expect(workspace.adapter().prepare({ runId: -1 })).rejects.toThrow();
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
