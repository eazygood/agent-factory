import { lstat, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CheckoutKind } from '../../src/entities/workspace-port.ts';
import {
  PRIVATE_MODE,
  RUN_LOG,
  daysMs,
  exists,
  modeOf,
  useWorkspaceFixture,
} from '../support/workspace-fixtures.ts';

const BAD_CLAIM_NUMBERS = [
  0,
  -1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.MAX_SAFE_INTEGER + 1,
];
const CHECKOUTS: [CheckoutKind, string][] = [
  ['session', 'session'],
  ['check', 'checks'],
  ['publish', 'publish'],
];
const CHECKOUT_DIRECTORIES = ['base', 'session', 'checks', 'publish'];
const RETENTION_DAYS = 7;

const workspace = useWorkspaceFixture();

describe('createWorkspaceAdapter claim numbers', () => {
  it.each(BAD_CLAIM_NUMBERS)(
    'prepare refuses claim number %s before creating anything',
    async (claimNumber) => {
      await expect(workspace.adapter().prepare({ runId: 7, claimNumber })).rejects.toThrow(
        'The claim number must be a positive integer',
      );
      expect(await exists({ path: workspace.rootDir })).toBe(false);
    },
  );

  it.each(BAD_CLAIM_NUMBERS)(
    'resetCheckout refuses claim number %s before touching anything',
    async (claimNumber) => {
      const dir = await workspace.seedRun({ name: 'run-7' });

      await expect(
        workspace.adapter().resetCheckout({ runId: 7, claimNumber, checkout: 'session' }),
      ).rejects.toThrow('The claim number must be a positive integer');
      expect(await readdir(join(dir, 'claim-1'))).toContain('session');
    },
  );

  it('keeps a path-traversal claim number out of every path', async () => {
    // Unchecked, this number climbs out of the workspace root and lands on `outside/checks`.
    const outside = join(workspace.sandbox, 'outside');
    const hostile = 'x/../../../outside' as unknown as number;

    await mkdir(join(outside, 'checks'), { recursive: true });
    await writeFile(join(outside, 'checks', 'precious'), 'data');
    await workspace.seedRun({ name: 'run-7' });

    await expect(workspace.adapter().prepare({ runId: 7, claimNumber: hostile })).rejects.toThrow();
    await expect(
      workspace.adapter().resetCheckout({ runId: 7, claimNumber: hostile, checkout: 'check' }),
    ).rejects.toThrow();
    expect(await readdir(outside)).toEqual(['checks']);
    expect(await readFile(join(outside, 'checks', 'precious'), 'utf8')).toBe('data');
  });

  it('checks the claim number before the run id', async () => {
    await expect(workspace.adapter().prepare({ runId: -1, claimNumber: 0 })).rejects.toThrow(
      'The claim number must be a positive integer',
    );
  });
});

describe('createWorkspaceAdapter.resetCheckout', () => {
  it.each(CHECKOUTS)(
    'empties only the %s checkout and recreates it owner-only',
    async (checkout, directory) => {
      const claimDir = join(await workspace.seedRun({ name: 'run-7' }), 'claim-1');

      await Promise.all(
        CHECKOUT_DIRECTORIES.map((name) => writeFile(join(claimDir, name, 'leftover'), 'x')),
      );

      await workspace.adapter().resetCheckout({ runId: 7, claimNumber: 1, checkout });

      expect(await readdir(join(claimDir, directory))).toEqual([]);
      expect(await modeOf({ path: join(claimDir, directory) })).toBe(PRIVATE_MODE);

      for (const untouched of CHECKOUT_DIRECTORIES.filter((name) => name !== directory)) {
        expect(await exists({ path: join(claimDir, untouched, 'leftover') })).toBe(true);
      }
    },
  );

  it('leaves the other claims, the log, control/ and publish/ alone', async () => {
    const dir = await workspace.seedRun({ name: 'run-7', claims: 2 });

    await writeFile(join(dir, 'claim-2', 'session', 'file'), 'x');
    await writeFile(join(dir, 'claim-1', 'publish', 'file'), 'x');

    await workspace.adapter().resetCheckout({ runId: 7, claimNumber: 1, checkout: 'session' });

    expect(await exists({ path: join(dir, 'claim-2', 'session', 'file') })).toBe(true);
    expect(await exists({ path: join(dir, 'claim-1', 'publish', 'file') })).toBe(true);
    expect(await exists({ path: join(dir, 'claim-1', 'control') })).toBe(true);
    expect(await readFile(join(dir, RUN_LOG), 'utf8')).toBe('log\n');
  });

  it('creates the checkout when it is absent, as it is right after prepare', async () => {
    const { sessionCheckoutPath } = await workspace.adapter().prepare({ runId: 7, claimNumber: 1 });

    await workspace.adapter().resetCheckout({ runId: 7, claimNumber: 1, checkout: 'session' });

    expect((await stat(sessionCheckoutPath)).isDirectory()).toBe(true);
  });

  it('replaces a symlink in place of the checkout without following it', async () => {
    const target = join(workspace.sandbox, 'elsewhere');
    const dir = await workspace.seedRun({ name: 'run-7' });
    const link = join(dir, 'claim-1', 'checks');

    await mkdir(target);
    await writeFile(join(target, 'precious'), 'data');
    await rm(link, { recursive: true });
    await symlink(target, link);

    await workspace.adapter().resetCheckout({ runId: 7, claimNumber: 1, checkout: 'check' });

    expect(await exists({ path: join(target, 'precious') })).toBe(true);
    expect((await lstat(link)).isDirectory()).toBe(true);
    expect(await readdir(link)).toEqual([]);
  });

  it('refuses an unknown checkout kind', async () => {
    const dir = await workspace.seedRun({ name: 'run-7' });
    const hostile = '../base' as unknown as CheckoutKind;

    await expect(
      workspace.adapter().resetCheckout({ runId: 7, claimNumber: 1, checkout: hostile }),
    ).rejects.toThrow('The checkout must be session, check or publish');
    expect(await exists({ path: join(dir, 'claim-1', 'base') })).toBe(true);
  });

  it('refuses an invalid run id', async () => {
    await expect(
      workspace.adapter().resetCheckout({ runId: 0, claimNumber: 1, checkout: 'session' }),
    ).rejects.toThrow('The run id must be a positive integer');
  });
});

describe('createWorkspaceAdapter removal with claims', () => {
  it('does not follow a symlink named run-5 when removing its claims', async () => {
    const target = join(workspace.sandbox, 'elsewhere');

    await mkdir(join(target, 'claim-1'), { recursive: true });
    await mkdir(workspace.rootDir, { recursive: true });
    await symlink(target, join(workspace.rootDir, 'run-5'));

    await workspace.adapter().remove({ runId: 5 });

    expect(await exists({ path: join(target, 'claim-1') })).toBe(true);
  });

  it('sweeps a whole old run, every claim included', async () => {
    const old = await workspace.seedRun({ name: 'run-1', ageMs: daysMs({ days: 30 }), claims: 2 });
    const fresh = await workspace.seedRun({ name: 'run-2', claims: 2 });

    expect(await workspace.adapter().removeOlderThan({ days: RETENTION_DAYS })).toBe(1);
    expect(await exists({ path: old })).toBe(false);
    expect(await exists({ path: join(fresh, 'claim-2', 'session') })).toBe(true);
  });

  // A retry removes an earlier run's checkouts this way, and its log is what a post-mortem reads.
  it('removes every claim of a run and keeps its log', async () => {
    const dir = await workspace.seedRun({ name: 'run-3', claims: 2 });

    await workspace.adapter().remove({ runId: 3 });

    expect(await readdir(dir)).toEqual([RUN_LOG]);
  });
});
