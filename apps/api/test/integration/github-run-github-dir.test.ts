import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { finishedMessages, readStage, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import {
  EDIT_UNDER_UPPERCASE_GITHUB_PATCH,
  RENAME_OUT_OF_GITHUB_PATCH,
} from '../support/run-patch-fixtures.ts';

const patchReturning = ({ patch }: { patch: string }) => ({
  sandbox: { exportPatch: () => Promise.resolve(patch) },
});

describe('workClaimedHeadlessRun: the .github/ gates', () => {
  const db = useMigratedDatabase();

  it.each([
    ['renames a file out of .github/', RENAME_OUT_OF_GITHUB_PATCH],
    ['edits a file under .GitHub/', EDIT_UNDER_UPPERCASE_GITHUB_PATCH],
  ])(
    'gate one refuses a patch that %s, before cloning or pushing anything',
    async (_name, patch) => {
      const { run, events, fake, claim } = await runScenario({
        db,
        ports: patchReturning({ patch }),
      });

      expect(run?.status).toBe('failed');
      expect(finishedMessages({ events })).toEqual([RUN_FAILURES.githubDirChanged]);
      expect(await readStage({ db, ticketId: claim.ticket.id })).toBe('failed');
      expect(fake.inputsOf('git.cloneBranch')).toHaveLength(1);
      expect(fake.inputsOf('github.mintInstallationToken')).toHaveLength(1);
      expect(fake.namesOf()).not.toContain('git.createCommitFromTree');
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(fake.namesOf()).not.toContain('workspace.remove');
    },
  );

  it.each([
    '.github/workflows/ci.yml',
    '.GitHub/workflows/ci.yml',
    '.github//workflows/ci.yml',
    '//.github/workflows/ci.yml',
    './.github/workflows/ci.yml',
    '.github/workflows/ci.yml\r',
    '.github',
    '.github/../x',
    'src/../.github/workflows/ci.yml',
  ])(
    'gate two refuses a commit that changes %j even when the patch paths showed nothing',
    async (path) => {
      const { run, events, fake, claim } = await runScenario({
        db,
        ports: {
          git: {
            exportPatchPaths: () => [],
            changedPaths: () => Promise.resolve(['src/map-limit.ts', path]),
          },
        },
      });

      expect(run?.status).toBe('failed');
      expect(finishedMessages({ events })).toEqual([RUN_FAILURES.githubDirChanged]);
      expect(fake.namesOf()).toContain('git.createCommitFromTree');
      expect(fake.inputsOf('git.changedPaths')).toHaveLength(1);
      expect((await readRunRow({ db, runId: claim.run.id }))['pushed_commits']).toEqual([]);
      expect(fake.namesOf()).not.toContain('git.pushCommit');
      expect(fake.namesOf()).not.toContain('workspace.remove');
    },
  );

  it('does not refuse a nested .github or a look-alike directory', async () => {
    const { run } = await runScenario({
      db,
      ports: {
        git: {
          changedPaths: () => Promise.resolve(['a/.github/x', '.githubx/y', 'docs/github.md']),
        },
      },
    });

    expect(run?.status).toBe('succeeded');
  });

  it('asks git to compare the commit with the commit the checks ran on', async () => {
    const { fake } = await runScenario({ db });

    expect(fake.inputsOf('git.changedPaths')).toEqual([
      expect.objectContaining({ base: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' }),
    ]);
  });
});
