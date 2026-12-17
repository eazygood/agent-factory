import { mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORKSPACE_RETENTION_DAYS } from '../../src/entities/run-constants.ts';
import {
  NOW_MS,
  RUN_LOG,
  SECOND_MS,
  daysMs,
  exists,
  useWorkspaceFixture,
} from '../support/workspace-fixtures.ts';

const workspace = useWorkspaceFixture();

describe('createWorkspaceAdapter.removeOlderThan', () => {
  it('removes an 8-day-old run directory and keeps a fresh one', async () => {
    const old = await workspace.seedRun({
      name: 'run-1',
      ageMs: daysMs({ days: WORKSPACE_RETENTION_DAYS + 1 }),
    });
    const fresh = await workspace.seedRun({ name: 'run-2' });

    const removed = await workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS });

    expect(removed).toBe(1);
    expect(await exists({ path: old })).toBe(false);
    expect(await exists({ path: fresh })).toBe(true);
  });

  it('keeps a directory just inside the age and removes one just outside it', async () => {
    const inside = await workspace.seedRun({
      name: 'run-3',
      ageMs: daysMs({ days: WORKSPACE_RETENTION_DAYS }) - SECOND_MS,
    });
    const outside = await workspace.seedRun({
      name: 'run-4',
      ageMs: daysMs({ days: WORKSPACE_RETENTION_DAYS }) + SECOND_MS,
    });

    expect(await workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS })).toBe(1);
    expect(await exists({ path: inside })).toBe(true);
    expect(await exists({ path: outside })).toBe(false);
  });

  it('removes the log with the directory', async () => {
    const old = await workspace.seedRun({ name: 'run-1', ageMs: daysMs({ days: 30 }) });

    await workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS });

    expect(await exists({ path: join(old, RUN_LOG) })).toBe(false);
  });

  it('leaves entries that are not run-<digits> directories alone, however old', async () => {
    const ageMs = daysMs({ days: 30 });
    const sibling = await workspace.seedRun({ name: 'keep-me', ageMs });
    const lookalike = await workspace.seedRun({ name: 'run-7-old', ageMs });
    const unsigned = await workspace.seedRun({ name: 'run-', ageMs });
    const file = join(workspace.rootDir, 'run-8');

    await writeFile(file, 'not a directory');
    await utimes(file, new Date(NOW_MS - ageMs), new Date(NOW_MS - ageMs));

    expect(await workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS })).toBe(0);

    for (const path of [sibling, lookalike, unsigned, file]) {
      expect(await exists({ path })).toBe(true);
    }
  });

  it('does not follow a symlink named run-9, and leaves its target alone', async () => {
    const target = join(workspace.sandbox, 'elsewhere');
    const link = join(workspace.rootDir, 'run-9');

    await mkdir(target);
    await writeFile(join(target, 'precious'), 'data');
    await mkdir(workspace.rootDir, { recursive: true });
    await symlink(target, link);
    const aged = new Date(NOW_MS - daysMs({ days: 30 }));

    await utimes(target, aged, aged);

    expect(await workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS })).toBe(0);
    expect(await exists({ path: join(target, 'precious') })).toBe(true);
    expect((await readdir(workspace.rootDir)).includes('run-9')).toBe(true);
  });

  it('answers 0 when the root does not exist yet', async () => {
    await expect(
      workspace.adapter().removeOlderThan({ days: WORKSPACE_RETENTION_DAYS }),
    ).resolves.toBe(0);
    expect(await exists({ path: workspace.rootDir })).toBe(false);
  });

  // Zero puts the cutoff at now, which would delete every run directory, the running ones too.
  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses days = %s and deletes nothing',
    async (days) => {
      const old = await workspace.seedRun({ name: 'run-1', ageMs: daysMs({ days: 30 }) });

      await expect(workspace.adapter().removeOlderThan({ days })).rejects.toThrow(
        'The retention must be a positive number of days',
      );
      expect(await exists({ path: old })).toBe(true);
    },
  );

  it('keeps going past a directory it cannot remove, and counts only the removed ones', async () => {
    const ageMs = daysMs({ days: 30 });
    const stuck = await workspace.seedRun({ name: 'run-1', ageMs });
    const next = await workspace.seedRun({ name: 'run-2', ageMs });
    const removeTree = async ({ path }: { path: string }) => {
      if (path === stuck) {
        throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      }

      await rm(path, { recursive: true, force: true });
    };

    const removed = await workspace
      .adapter({ removeTree })
      .removeOlderThan({ days: WORKSPACE_RETENTION_DAYS });

    expect(removed).toBe(1);
    expect(await exists({ path: stuck })).toBe(true);
    expect(await exists({ path: next })).toBe(false);
  });
});

describe('createWorkspaceAdapter.removeForTicketRuns', () => {
  it('removes the named run directories whole, log included, and no other', async () => {
    const first = await workspace.seedRun({ name: 'run-1' });
    const second = await workspace.seedRun({ name: 'run-2' });
    const third = await workspace.seedRun({ name: 'run-3' });

    await workspace.adapter().removeForTicketRuns({ runIds: [1, 3] });

    expect(await exists({ path: first })).toBe(false);
    expect(await exists({ path: third })).toBe(false);
    expect(await exists({ path: second })).toBe(true);
  });

  it('is not an error for a run with no directory, or for an empty list', async () => {
    await workspace.seedRun({ name: 'run-2' });

    await expect(
      workspace.adapter().removeForTicketRuns({ runIds: [99] }),
    ).resolves.toBeUndefined();
    await expect(workspace.adapter().removeForTicketRuns({ runIds: [] })).resolves.toBeUndefined();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    'refuses the id %s and deletes nothing, not even the valid ids before it',
    async (bad) => {
      const valid = await workspace.seedRun({ name: 'run-1' });

      await expect(workspace.adapter().removeForTicketRuns({ runIds: [1, bad] })).rejects.toThrow();
      expect(await exists({ path: valid })).toBe(true);
    },
  );

  it('keeps a path-traversal id away from rm', async () => {
    // Unchecked, this id climbs out of the workspace root and lands on `outside`.
    const outside = join(workspace.sandbox, 'outside');
    const hostile = 'x/../../outside' as unknown as number;

    await mkdir(outside);
    await writeFile(join(outside, 'precious'), 'data');
    await workspace.seedRun({ name: 'run-1' });

    await expect(workspace.adapter().removeForTicketRuns({ runIds: [hostile] })).rejects.toThrow();
    expect(await readFile(join(outside, 'precious'), 'utf8')).toBe('data');
  });
});
