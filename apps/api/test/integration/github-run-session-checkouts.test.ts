import { access, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { CheckResult } from '../../src/entities/run-ports.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, runHeadless } from '../support/github-run-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, git, useGitSandbox } from '../support/git-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { briefRecordingAgent, checkFailing } from '../support/session-loop-fixtures.ts';

const TIME_LIMIT = { status: 'failed' as const, message: RUN_FAILURES.agentLimit };
const AGENT_FILE = 'src/feature.txt';
const BUILD_OUTPUT = 'dist/out.js';
const PUBLISH_DIRECTORY = 'publish';
const FIRST_SESSION = 0;
const SECOND_SESSION = 1;
const CHECK_PASSED: CheckResult = { exitCode: 0, timedOut: false, rawOutputTail: '' };

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

const writeInto = async ({ dir, path }: { dir: string; path: string }) => {
  await mkdir(join(dir, path, '..'), { recursive: true });
  await writeFile(join(dir, path), `${path}\n`);
};

// Real git and workspace directories, with the export container's work done on the host because
// the fixture has no Docker. `checkResults` are the check results in order; later ones pass.
const diskPorts = ({
  sandbox,
  published,
  checkResults = [],
}: {
  sandbox: ReturnType<typeof useGitSandbox>;
  published: string[];
  checkResults?: CheckResult[];
}) => {
  const realGit = createGitAdapter();
  const workspace = createWorkspaceAdapter({ rootDir: join(sandbox.root(), 'workspaces') });
  const remaining = [...checkResults];

  return fakeRunPorts({
    workspace: { prepare: workspace.prepare, resetCheckout: workspace.resetCheckout },
    git: {
      cloneBranch: (input) => realGit.cloneBranch({ ...input, url: sandbox.remote() }),
      headCommit: realGit.headCommit,
      cloneLocal: realGit.cloneLocal,
      // The publish clone is the only place a patch is applied for publishing.
      applyPatch: (input) => {
        if (input.dir.endsWith(PUBLISH_DIRECTORY)) {
          published.push(input.patch);
        }

        return realGit.applyPatch(input);
      },
    },
    sandbox: {
      exportPatch: ({ sessionCheckoutPath, baseCommit }) => {
        git({ cwd: sessionCheckoutPath, args: ['add', '-A'] });

        return Promise.resolve(
          git({ cwd: sessionCheckoutPath, args: ['diff', '--cached', '--binary', baseCommit] }),
        );
      },
      runCheck: async ({ checkoutPath }) => {
        await writeInto({ dir: checkoutPath, path: BUILD_OUTPUT });

        return remaining.shift() ?? CHECK_PASSED;
      },
    },
  });
};

describe(
  'workClaimedHeadlessRun: session checkouts on disk',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    const db = useMigratedDatabase();
    const sandbox = useGitSandbox();

    it('a repair session starts from base plus the previous patch only', async () => {
      const seenByRepair = { buildOutput: true, agentFile: false };
      const published: string[] = [];
      const { agent } = briefRecordingAgent({
        during: async ({ sessionIndex, workspacePath }) => {
          const dir = workspacePath!;

          if (sessionIndex === FIRST_SESSION) {
            await writeInto({ dir, path: AGENT_FILE });
          }
          if (sessionIndex === SECOND_SESSION) {
            seenByRepair.buildOutput = await exists(join(dir, BUILD_OUTPUT));
            seenByRepair.agentFile = await exists(join(dir, AGENT_FILE));
          }
        },
      });
      const fake = diskPorts({ sandbox, published, checkResults: [checkFailing()] });
      const claim = await claimConfiguredRun({ db });
      const run = await runHeadless({ db, claim, fake, agent });

      expect(run?.status).toBe('succeeded');
      expect(seenByRepair).toEqual({ buildOutput: false, agentFile: true });
      expect(published).toHaveLength(1);
      expect(published[0]).toContain(AGENT_FILE);
      expect(published[0]).not.toContain('dist/');
    });

    it('a retry after a time limit starts from the files the limit left behind', async () => {
      const seenByRetry = { agentFile: false };
      const published: string[] = [];
      const { agent } = briefRecordingAgent({
        outcomes: [TIME_LIMIT],
        during: async ({ sessionIndex, workspacePath }) => {
          const dir = workspacePath!;

          if (sessionIndex === FIRST_SESSION) {
            await writeInto({ dir, path: AGENT_FILE });
          }
          if (sessionIndex === SECOND_SESSION) {
            seenByRetry.agentFile = await exists(join(dir, AGENT_FILE));
          }
        },
      });
      const fake = diskPorts({ sandbox, published });
      const claim = await claimConfiguredRun({ db });
      const run = await runHeadless({ db, claim, fake, agent });

      expect(run?.status).toBe('succeeded');
      expect(seenByRetry).toEqual({ agentFile: true });
      expect(published).toHaveLength(1);
      expect(published[0]).toContain(AGENT_FILE);
    });
  },
);
