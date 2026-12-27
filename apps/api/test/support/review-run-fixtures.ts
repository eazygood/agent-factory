import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { Knex } from 'knex';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { createWorkspaceAdapter } from '../../src/adapters/workspace-adapter.ts';
import type { AgentOutcome, CodingAgent } from '../../src/entities/coding-agent.ts';
import type { GithubPort, GitPort } from '../../src/entities/run-ports.ts';
import type { ClaimedRun } from '../../src/managers/worker-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeRunPorts, PULL_REQUEST } from './fake-run-ports.ts';
import { BASE_BRANCH, git, type GitSandbox } from './git-fixtures.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  runHeadless,
} from './github-run-fixtures.ts';
import { BRANCH } from './publish-branch-fixtures.ts';

export const REVIEW_ID = 900;
export const AGENT_FILE = 'src/agent.txt';
export const FACTORY_FILE = 'src/factory.txt';
export const OWNER_FILE = 'src/owner.txt';
export const OPEN_PULL_REQUEST = { ...PULL_REQUEST, state: 'open' as const, merged: false };

const SUCCEEDED: AgentOutcome = { status: 'succeeded', message: 'Agent finished' };

export const writeInto = async ({
  dir,
  path,
  content = `${path}\n`,
}: {
  dir: string;
  path: string;
  content?: string | Buffer;
}) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), content);
};

// One scratch clone of the remote that plays the people who push to it.
export const remoteRepo = ({ sandbox }: { sandbox: GitSandbox }) => {
  const dir = () => join(sandbox.root(), 'people');
  const run = (...args: string[]) => git({ cwd: dir(), args }).trim();
  const tip = (branch: string = BRANCH) =>
    git({ cwd: sandbox.remote(), args: ['rev-parse', branch] }).trim();
  const commit = async ({
    path,
    content,
    branch = BRANCH,
  }: {
    path: string;
    content?: string | Buffer;
    branch?: string;
  }) => {
    run('fetch', '--quiet', 'origin');
    run('checkout', '--quiet', '-B', branch, `origin/${branch}`);
    await writeInto({ dir: dir(), path, ...(content === undefined ? {} : { content }) });
    run('add', '-A');
    run('commit', '--quiet', '-m', path);
    run('push', '--quiet', 'origin', branch);

    return run('rev-parse', 'HEAD');
  };
  // A pull request branch with the factory's commit and then the owner's; its tip is reviewed.
  const openBranch = async () => {
    git({ cwd: sandbox.root(), args: ['clone', '--quiet', sandbox.remote(), dir()] });
    run('push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH}`);
    await commit({ path: FACTORY_FILE });

    return commit({ path: OWNER_FILE });
  };
  const mergeMain = (...options: string[]) => {
    run('fetch', '--quiet', 'origin');
    run('checkout', '--quiet', '-B', BRANCH, `origin/${BRANCH}`);
    run('merge', '--quiet', '--no-edit', ...options, `origin/${BASE_BRANCH}`);
    run('push', '--quiet', 'origin', BRANCH);

    return run('rev-parse', 'HEAD');
  };
  const deleteBranch = () => run('push', '--quiet', 'origin', `:${BRANCH}`);
  const parentsOf = (id: string) =>
    git({ cwd: sandbox.remote(), args: ['log', '-1', '--format=%P', id] })
      .trim()
      .split(' ');
  const changedPaths = (from: string, to: string) =>
    git({ cwd: sandbox.remote(), args: ['diff', '--name-only', from, to] })
      .split('\n')
      .filter(Boolean);

  const fileAt = (id: string, path: string) =>
    git({ cwd: sandbox.remote(), args: ['show', `${id}:${path}`] });

  return { openBranch, commit, mergeMain, deleteBranch, tip, parentsOf, changedPaths, fileAt };
};

// Real git and workspace directories; the export container's work is done on the host.
export const reviewPorts = ({
  sandbox,
  github = {},
  gitPort = {},
}: {
  sandbox: GitSandbox;
  github?: Partial<GithubPort>;
  gitPort?: Partial<GitPort>;
}) => {
  const real = createGitAdapter();
  const workspace = createWorkspaceAdapter({ rootDir: join(sandbox.root(), 'workspaces') });

  return fakeRunPorts({
    workspace: { prepare: workspace.prepare, resetCheckout: workspace.resetCheckout },
    git: {
      ...real,
      cloneBranch: (input) => real.cloneBranch({ ...input, url: sandbox.remote() }),
      ...gitPort,
    },
    sandbox: {
      exportPatch: ({ sessionCheckoutPath, baseCommit }) => {
        git({ cwd: sessionCheckoutPath, args: ['add', '-A'] });

        return Promise.resolve(
          git({ cwd: sessionCheckoutPath, args: ['diff', '--cached', '--binary', baseCommit] }),
        );
      },
    },
    github: {
      findPullRequestByBranch: () => Promise.resolve(OPEN_PULL_REQUEST),
      ...github,
    },
  });
};

export const claimReviewRun = async ({
  db,
  commit,
}: {
  db: Knex;
  commit: string;
}): Promise<ClaimedRun> => {
  const claim = await claimConfiguredRun({ db });

  await db(DbTables.Runs)
    .where({ id: claim.run.id })
    .update({ review_id: REVIEW_ID, reviewed_commit: commit });

  return { ...claim, run: { ...claim.run, review: { id: REVIEW_ID, commit } } };
};

type Session = { workspacePath: string; input: Parameters<CodingAgent['workTicket']>[0] };

// Writes AGENT_FILE unless `during` replaces what the session does.
export const reviewAgent = ({
  during = ({ workspacePath }) => writeInto({ dir: workspacePath, path: AGENT_FILE }),
}: { during?: (session: Session) => Promise<unknown> } = {}) => {
  const sessions: Session['input'][] = [];
  const agent = headlessAgent({
    workTicket: async (input) => {
      sessions.push(input);
      await during({ workspacePath: input.workspacePath!, input });

      return SUCCEEDED;
    },
  });

  return { agent, sessions };
};

export const workReview = async ({
  db,
  claim,
  fake,
  agent = reviewAgent().agent,
}: {
  db: Knex;
  claim: ClaimedRun;
  fake: ReturnType<typeof reviewPorts>;
  agent?: CodingAgent;
}) => {
  const run = await runHeadless({ db, claim, fake, agent });
  const events = await readEvents({ db, ticketId: claim.ticket.id });

  return { run, events, finished: finishedMessages({ events }) };
};
