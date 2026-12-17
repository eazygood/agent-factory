import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { RUN_LOG, exists, useWorkspaceFixture } from '../support/workspace-fixtures.ts';

// What a worker from before claims left in a run directory, next to the log.
const OLDER_LAYOUT_DIRECTORIES = ['repo', 'publish', 'control'];
const STRANGER = 'notes.txt';

const workspace = useWorkspaceFixture();

describe('createWorkspaceAdapter.remove', () => {
  it('removes the directories of the older layout too, so a run it left behind is cleaned', async () => {
    const dir = join(workspace.rootDir, 'run-5');

    for (const name of OLDER_LAYOUT_DIRECTORIES) {
      await mkdir(join(dir, name), { recursive: true });
    }

    await writeFile(join(dir, RUN_LOG), 'log\n');

    await workspace.adapter().remove({ runId: 5 });

    expect(await readdir(dir)).toEqual([RUN_LOG]);
  });

  it('leaves alone what is neither a claim directory, an older directory nor the log', async () => {
    const dir = await workspace.seedRun({ name: 'run-5', claims: 2 });

    await writeFile(join(dir, STRANGER), 'not ours');
    await mkdir(join(dir, 'claim-latest'));

    await workspace.adapter().remove({ runId: 5 });

    expect((await readdir(dir)).sort()).toEqual(['claim-latest', STRANGER, RUN_LOG].sort());
  });
});

describe('createWorkspaceAdapter.resetCheckout before prepare', () => {
  it('rejects and creates no claim directory when the claim was never prepared', async () => {
    const dir = await workspace.seedRun({ name: 'run-7' });

    await expect(
      workspace.adapter().resetCheckout({ runId: 7, claimNumber: 9, checkout: 'session' }),
    ).rejects.toThrow('ENOENT');
    expect(await exists({ path: join(dir, 'claim-9') })).toBe(false);
  });
});
