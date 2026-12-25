import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { finishedMessages, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const BASE_LIST = { readFileAtCommit: () => Promise.resolve('src/\n') };

describe('workClaimedHeadlessRun: protected paths', () => {
  const db = useMigratedDatabase();

  it('gate one refuses a patch that changes a listed path, before any check', async () => {
    const { run, events, fake } = await runScenario({ db, ports: { git: BASE_LIST } });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.protectedPathChanged]);
    expect(fake.namesOf()).not.toContain('sandbox.runCheck');
    expect(fake.namesOf()).not.toContain('git.pushCommit');
  });

  it('gate two refuses a commit that changes a listed path', async () => {
    const git = {
      ...BASE_LIST,
      exportPatchPaths: () => [],
      changedPaths: () => Promise.resolve(['src/map-limit.ts']),
    };
    const { run, events, fake } = await runScenario({ db, ports: { git } });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.protectedPathChanged]);
    expect(fake.namesOf()).not.toContain('git.pushCommit');
  });

  it('fails the run when the list cannot be read', async () => {
    const git = { readFileAtCommit: () => Promise.reject(new Error('git ls-tree failed')) };
    const { run, events, fake } = await runScenario({ db, ports: { git } });

    expect(run?.status).toBe('failed');
    expect(finishedMessages({ events })).toEqual([RUN_FAILURES.cloneFailed]);
    expect(fake.namesOf()).not.toContain('sandbox.exportPatch');
  });
});
