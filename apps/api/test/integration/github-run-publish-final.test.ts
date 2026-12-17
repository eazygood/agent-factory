import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { TREE_HASH } from '../support/fake-run-ports.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import { finishedMessages, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { BACKOFF_MS } from '../support/publish-retry-fixtures.ts';

const OTHER_TREE = 'beef'.repeat(10);

describe('workClaimedHeadlessRun: publish failures no retry can change', () => {
  const db = useMigratedDatabase();

  const publishClones = ({ fake }: Awaited<ReturnType<typeof runScenario>>) =>
    (fake.inputsOf('git.cloneBranch') as { dir: string }[]).filter(({ dir }) =>
      dir.endsWith('/publish'),
    );

  it('a change under .github/ is refused on the first try', async () => {
    const waits = recordingWaits();
    const scenario = await runScenario({
      db,
      ports: { git: { changedPaths: () => Promise.resolve(['.github/workflows/ci.yml']) } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(finishedMessages({ events: scenario.events })).toEqual([RUN_FAILURES.githubDirChanged]);
    expect(waits.delays).toEqual([]);
    expect(publishClones(scenario)).toHaveLength(1);
  });

  it('a commit that changes no path is refused on the first try', async () => {
    const waits = recordingWaits();
    const scenario = await runScenario({
      db,
      ports: { git: { changedPaths: () => Promise.resolve([]) } },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(finishedMessages({ events: scenario.events })).toEqual([RUN_FAILURES.nothingChanged]);
    expect(waits.delays).toEqual([]);
    expect(publishClones(scenario)).toHaveLength(1);
  });

  it('a tree other than the tested one fails on the first try', async () => {
    const waits = recordingWaits();
    const scenario = await runScenario({
      db,
      ports: {
        git: {
          applyPatch: ({ dir }) =>
            Promise.resolve(dir.endsWith('/publish') ? OTHER_TREE : TREE_HASH),
        },
      },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(finishedMessages({ events: scenario.events })).toEqual([RUN_FAILURES.publishFailed]);
    expect(waits.delays).toEqual([]);
    expect(publishClones(scenario)).toHaveLength(1);
    expect(scenario.fake.lines.join('\n')).toContain('tree mismatch');
  });

  it('a publish clone that cannot be made is retried', async () => {
    const waits = recordingWaits();
    let clones = 0;
    const scenario = await runScenario({
      db,
      ports: {
        git: {
          cloneBranch: ({ dir }) => {
            clones += dir.endsWith('/publish') ? 1 : 0;

            return clones === 1 ? Promise.reject(new Error('network')) : Promise.resolve();
          },
        },
      },
      waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
    });

    expect(scenario.run?.status).toBe('succeeded');
    expect(waits.delays).toEqual([BACKOFF_MS[0]]);
  });
});
