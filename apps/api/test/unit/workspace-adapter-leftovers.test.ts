import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { RUN_LOG, exists, useWorkspaceFixture } from '../support/workspace-fixtures.ts';

const workspace = useWorkspaceFixture();

describe('createWorkspaceAdapter.prepare with a leftover run directory', () => {
  it('removes its clones and log on the first claim', async () => {
    const stale = await workspace.seedRun({ name: 'run-7' });

    await workspace.adapter().prepare({ runId: 7, claimNumber: 1 });

    expect(await exists({ path: join(stale, 'claim-1', 'base') })).toBe(false);
    expect(await exists({ path: join(stale, RUN_LOG) })).toBe(false);
  });

  it('keeps the log and the first claim when a later claim is prepared', async () => {
    const dir = await workspace.seedRun({ name: 'run-7' });

    await workspace.adapter().prepare({ runId: 7, claimNumber: 2 });

    expect(await exists({ path: join(dir, 'claim-1', 'base') })).toBe(true);
    expect(await exists({ path: join(dir, RUN_LOG) })).toBe(true);
  });
});
