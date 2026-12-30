import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import { createNoTracing } from '../../src/adapters/tracing/no-tracing-adapter.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { redact } from '../../src/entities/redaction.ts';
import type { RunLog } from '../../src/entities/run-log.ts';
import type { IssueSnapshot, RunPorts } from '../../src/entities/run-ports.ts';
import { fakeWorkspaceDirs } from './fake-workspace-dirs.ts';
import { EDIT_PATCH } from './run-patch-fixtures.ts';
import { fakeGate } from './fake-gate.ts';
import { wrap } from './wrap-port.ts';

export const BASE_COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
export const TREE_HASH = 'c0ffee0123456789abcdef0123456789abcdef01';
export const MERGE_COMMIT = 'd1ce5eed0123456789abcdef0123456789abcdef';
export const DEFAULT_BRANCH = 'main';
export const PULL_REQUEST = { number: 42, url: 'https://github.com/factory-owner/gamma/pull/42' };
export const ISSUE: IssueSnapshot = {
  title: 'Cap the map limit',
  body: 'It should stop at ten.',
  state: 'open',
};
export const BOT = {
  name: 'factory-bot[bot]',
  email: '1+factory-bot[bot]@users.noreply.github.com',
};

export type PortCall = { name: string; input: unknown };

type Overrides = { [Port in keyof RunPorts]?: Partial<RunPorts[Port]> };

export type FakeRunPorts = {
  ports: RunPorts;
  // Every port and log call in order, so a test can say what came before what.
  calls: PortCall[];
  secrets: string[];
  lines: string[];
  logState: { opened: string | null; closed: boolean };
  log: RunLog;
  inputsOf: (name: string) => unknown[];
  namesOf: () => string[];
};

// In-memory stand-ins that touch no disk, git, Docker or network. The patch parser is the real
// one, a pure function, so the first `.github/` gate reads real patch text.
export const fakeRunPorts = (overrides: Overrides = {}): FakeRunPorts => {
  const calls: PortCall[] = [];
  const secrets: string[] = [];
  const lines: string[] = [];
  const logState = { opened: null as string | null, closed: false };
  let minted = 0;

  const log: RunLog = {
    addSecret: (value) => {
      calls.push({ name: 'log.addSecret', input: value });
      secrets.push(value);
    },
    write: (line) => {
      calls.push({ name: 'log.write', input: line });
      lines.push(line);
    },
    redact: (text) => redact({ text, secrets }),
    close: () => {
      logState.closed = true;

      return Promise.resolve();
    },
  };

  const ports: RunPorts = {
    workspace: wrap({
      name: 'workspace',
      calls,
      port: {
        prepare: ({ runId, claimNumber }) =>
          Promise.resolve(fakeWorkspaceDirs({ runId, claimNumber })),
        resetCheckout: () => Promise.resolve(),
        remove: () => Promise.resolve(),
        removeOlderThan: () => Promise.resolve(0),
        ...overrides.workspace,
      },
    }),
    sandbox: wrap({
      name: 'sandbox',
      calls,
      port: {
        runCheck: () => Promise.resolve({ exitCode: 0, timedOut: false, rawOutputTail: '' }),
        exportPatch: () => Promise.resolve(EDIT_PATCH),
        ...overrides.sandbox,
      },
    }),
    gate: wrap({ name: 'gate', calls, port: { ...fakeGate().port, ...overrides.gate } }),
    git: wrap({
      name: 'git',
      calls,
      port: {
        cloneBranch: () => Promise.resolve(),
        createBranch: () => Promise.resolve(),
        headCommit: () => Promise.resolve(BASE_COMMIT),
        readFileAtCommit: () => Promise.resolve(null),
        exportPatchPaths,
        changedPaths: () => Promise.resolve(['src/map-limit.ts']),
        cloneLocal: () => Promise.resolve(),
        applyPatch: () => Promise.resolve(TREE_HASH),
        fetchRemoteBranch: () => Promise.resolve(null),
        createCommitFromTree: () => Promise.resolve(MERGE_COMMIT),
        treeOfCommit: () => Promise.resolve(TREE_HASH),
        pushCommit: () => Promise.resolve(),
        mergeBase: () => Promise.resolve(BASE_COMMIT),
        diffPatch: () => Promise.resolve(EDIT_PATCH),
        matchingLines: () => Promise.resolve([]),
        mergeCommits: () =>
          Promise.resolve({ tree: TREE_HASH, conflictPaths: [], needsHandResolution: false }),
        ...overrides.git,
      },
    }),
    github: wrap({
      name: 'github',
      calls,
      port: {
        mintInstallationToken: () => Promise.resolve(`ghs_minted_token_${(minted += 1)}`),
        fetchDefaultBranch: () => Promise.resolve(DEFAULT_BRANCH),
        botIdentity: () => Promise.resolve(BOT),
        openPullRequest: () => Promise.resolve(PULL_REQUEST),
        requestReview: () => Promise.resolve(),
        findPullRequestByBranch: () => Promise.resolve(null),
        fetchPullRequestMergeStatus: () => Promise.resolve('mergeable'),
        fetchPullRequestChecks: () => Promise.resolve('pending'),
        updatePullRequest: () => Promise.resolve(),
        fetchIssue: () => Promise.resolve(ISSUE),
        fetchIssueComments: () => Promise.resolve([]),
        fetchReviewBody: () => Promise.resolve(''),
        fetchReviewLineComments: () => Promise.resolve([]),
        fetchFailedChecks: () => Promise.resolve([]),
        commentOnPullRequest: () => Promise.resolve(),
        ...overrides.github,
      },
    }),
    // Gives the agent nothing to bill: a test that needs usage overrides `open`.
    modelAccess: wrap({
      name: 'modelAccess',
      calls,
      port: {
        open: () => ({ env: {}, billing: 'api_key', secrets: [] }),
        close: () => Promise.resolve({ usage: EMPTY_USAGE, refusal: null }),
        ...overrides.modelAccess,
      },
    }),
    // Finds nothing to remove: a test that needs containers overrides `listManaged`.
    janitor: wrap({
      name: 'janitor',
      calls,
      port: {
        listManaged: () => Promise.resolve([]),
        remove: () => Promise.resolve(),
        listManagedNetworks: () => Promise.resolve([]),
        removeNetworks: () => Promise.resolve(),
        ...overrides.janitor,
      },
    }),
    // The Docker VM sees the workspaces directory: a test of the refusal overrides `check`.
    mountCheck: wrap({
      name: 'mountCheck',
      calls,
      port: { check: () => Promise.resolve(), ...overrides.mountCheck },
    }),
    log: wrap({
      name: 'log',
      calls,
      port: {
        open: ({ path }) => {
          logState.opened = path;

          return log;
        },
        ...overrides.log,
      },
    }),
    // Not wrapped: nothing records its calls, so a test that needs them overrides a method.
    tracing: { ...createNoTracing(), ...overrides.tracing },
  };

  return {
    ports,
    calls,
    secrets,
    lines,
    logState,
    log,
    inputsOf: (name) => calls.filter((call) => call.name === name).map((call) => call.input),
    namesOf: () => calls.map((call) => call.name),
  };
};
