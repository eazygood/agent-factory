import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, runHeadless } from '../support/github-run-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, git, useGitSandbox } from '../support/git-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { briefRecordingAgent, checkFailing } from '../support/session-loop-fixtures.ts';

const AGENT_FILE = 'src/feature.txt';
const BUILD_OUTPUT = 'dist/out.js';
const FIRST_SESSION = 0;
const REPAIR_SESSION = 1;

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const writeInto = async ({ dir, path }: { dir: string; path: string }) => {
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), `${path}\n`);
};

describe(
  'workClaimedHeadlessRun: session checkouts on disk',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    it('a repair session starts from base plus the previous patch only', async () => {
      const realGit = createGitAdapter();
      const workspace = createWorkspaceAdapter({ rootDir: join(sandbox.root(), 'workspaces') });
      const seenByRepair = { buildOutput: true, agentFile: false };
      const published: string[] = [];
      let checksRun = 0;

      const { agent } = briefRecordingAgent({
        during: async ({ sessionIndex, workspacePath }) => {
          const dir = workspacePath!;

          if (sessionIndex === FIRST_SESSION) {
            await writeInto({ dir, path: AGENT_FILE });
          }
          if (sessionIndex === REPAIR_SESSION) {
            seenByRepair.buildOutput = await exists(join(dir, BUILD_OUTPUT));
            seenByRepair.agentFile = await exists(join(dir, AGENT_FILE));
          }
        },
      });
      const fake = fakeRunPorts({
        workspace: { prepare: workspace.prepare, resetCheckout: workspace.resetCheckout },
        git: {
          cloneBranch: (input) => realGit.cloneBranch({ ...input, url: sandbox.remote() }),
          headCommit: realGit.headCommit,
          cloneLocal: realGit.cloneLocal,
          applyPatch: realGit.applyPatch,
          applyAndCommit: ({ patch }) => {
            published.push(patch);

            return Promise.resolve('committed');
          },
        },
        sandbox: {
          // What the export container does, run on the host because the fixture has no Docker.
          exportPatch: ({ sessionCheckoutPath, baseCommit }) => {
            git({ cwd: sessionCheckoutPath, args: ['add', '-A'] });

            return Promise.resolve(
              git({ cwd: sessionCheckoutPath, args: ['diff', '--cached', '--binary', baseCommit] }),
            );
          },
          runCheck: async ({ checkoutPath }) => {
            checksRun += 1;
            await writeInto({ dir: checkoutPath, path: BUILD_OUTPUT });

            return checksRun === 1
              ? checkFailing()
              : { exitCode: 0, timedOut: false, outputTail: '' };
          },
        },
      });
      const claim = await claimConfiguredRun({ db });
      const run = await runHeadless({ db, claim, fake, agent });

      expect(run?.status).toBe('succeeded');
      expect(seenByRepair).toEqual({ buildOutput: false, agentFile: true });
      expect(published).toHaveLength(1);
      expect(published[0]).toContain(AGENT_FILE);
      expect(published[0]).not.toContain('dist/');
    });
  },
);
