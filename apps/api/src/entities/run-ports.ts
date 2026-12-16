import type { ModelUsage } from './model-usage.ts';
import type { RunLog } from './run-log.ts';

// Bounds for one call. The manager passes the run's signal; whoever implements the port owns
// the timeout, so a stuck clone or push cannot hold the lease.
export type CallLimits = { signal?: AbortSignal | undefined; timeoutMs?: number | undefined };

// One claim's directories, all under `run-<id>/claim-<n>/` except the log, which every claim of
// the run appends to. `controlPath` sits beside the checkouts, never inside one, so nothing the
// agent writes to its checkout can reach it.
export type PreparedWorkspace = {
  // Host-only clone of the default branch; never mounted into a container.
  baseClonePath: string;
  // Mounted into the agent's container; recreated for each session.
  sessionCheckoutPath: string;
  // Mounted into the check containers; recreated for each check run.
  checkCheckoutPath: string;
  publishPath: string;
  controlPath: string;
  logPath: string;
};

export type CheckoutKind = 'session' | 'check';

export type WorkspacePort = {
  // Rejects a `claimNumber` that is not a positive integer before it builds any path. The
  // checkouts, the base clone and the publish clone are left absent for their creator.
  prepare: (input: { runId: number; claimNumber: number }) => Promise<PreparedWorkspace>;
  // Empties one checkout of the claim and recreates it, owner-only; the others stay as they are.
  resetCheckout: (input: {
    runId: number;
    claimNumber: number;
    checkout: CheckoutKind;
  }) => Promise<void>;
  // Deletes every claim's directories, clones included; the run log stays.
  remove: (input: { runId: number }) => Promise<void>;
  // Deletes whole run directories, log included, whose directory is older than `days`. Resolves
  // with how many it removed.
  removeOlderThan: (input: { days: number }) => Promise<number>;
  // A ticket's earlier runs: their whole directories, log included.
  removeForTicketRuns: (input: { runIds: number[] }) => Promise<void>;
};

export type CheckResult = { exitCode: number | null; timedOut: boolean };

// The sandbox runs nothing on the host. A killed container is the adapter's business: it kills
// on `signal`, so the port has no kill of its own.
export type SandboxPort = {
  runCheck: (input: {
    runId: number;
    sessionCheckoutPath: string;
    command: string;
    timeoutMs: number;
    signal: AbortSignal;
    writeLog: (line: string) => void;
  }) => Promise<CheckResult>;
  // The export is a container of its own, so it gets the run's signal like a check does.
  exportPatch: (input: {
    runId: number;
    sessionCheckoutPath: string;
    baseCommit: string;
    signal: AbortSignal;
  }) => Promise<string>;
};

export type CommitAuthor = { name: string; email: string };

export type GitPort = {
  cloneBranch: (
    input: { url: string; branch: string; dir: string; token: string } & CallLimits,
  ) => Promise<void>;
  // The branch is cut from `startPoint` when given, else from HEAD. A start point that is not a
  // commit in the clone must reject and create nothing.
  createBranch: (
    input: { dir: string; branch: string; startPoint?: string } & CallLimits,
  ) => Promise<void>;
  headCommit: (input: { dir: string } & CallLimits) => Promise<string>;
  // Over-reports paths on purpose, so it is a refusal test and never a list of what changed.
  exportPatchPaths: (input: { patch: string }) => string[];
  // The paths that differ between the commits `base` and `head`, which is any revision git knows.
  changedPaths: (
    input: { dir: string; base: string; head: string } & CallLimits,
  ) => Promise<string[]>;
  applyAndCommit: (
    input: { dir: string; patch: string; message: string; author: CommitAuthor } & CallLimits,
  ) => Promise<'committed' | 'empty'>;
  pushBranch: (input: { dir: string; branch: string; token: string } & CallLimits) => Promise<void>;
  // Clones a local repository without hardlinks, so nothing written to the clone reaches the
  // source, and detaches HEAD at `commit`, which must be a full object id.
  cloneLocal: (
    input: { sourceDir: string; dir: string; commit: string } & CallLimits,
  ) => Promise<void>;
  // Applies the patch to HEAD's index and resolves with the tree it makes; the checkout is left
  // staged, HEAD unmoved. An empty patch resolves with HEAD's own tree. The index must be clean at
  // HEAD before the call: a dirty one would change the tree.
  applyPatch: (input: { dir: string; patch: string } & CallLimits) => Promise<string>;
  // Resolves with the tip of the branch, now present locally, or null when the remote has no such
  // branch. A remote that cannot be asked rejects, so null never hides an outage.
  fetchRemoteBranch: (
    input: { dir: string; branch: string; token: string } & CallLimits,
  ) => Promise<string | null>;
  // Writes only the commit object: no branch, HEAD or index moves.
  createCommitFromTree: (
    input: {
      dir: string;
      tree: string;
      parents: string[];
      message: string;
      author: CommitAuthor;
    } & CallLimits,
  ) => Promise<string>;
  treeOfCommit: (input: { dir: string; commit: string } & CallLimits) => Promise<string>;
  // Pushes `commit` to `refs/heads/<branch>` without force, so a commit that does not contain the
  // branch's tip is rejected.
  pushCommit: (
    input: { dir: string; commit: string; branch: string; token: string } & CallLimits,
  ) => Promise<void>;
};

export type GithubPort = {
  mintInstallationToken: (
    input: { installationId: number; repo: string } & CallLimits,
  ) => Promise<string>;
  // Needed because nothing stores a repo's default branch yet.
  fetchDefaultBranch: (input: { token: string; repo: string } & CallLimits) => Promise<string>;
  botIdentity: (limits?: CallLimits) => Promise<CommitAuthor>;
  openPullRequest: (
    input: {
      token: string;
      repo: string;
      head: string;
      base: string;
      title: string;
      body: string;
    } & CallLimits,
  ) => Promise<{ number: number; url: string }>;
  requestReview: (
    input: { token: string; repo: string; number: number; reviewer: string } & CallLimits,
  ) => Promise<void>;
};

// How a run reaches its model. `open` is synchronous and gives the agent what it needs to call
// the model: `env` for its container, the `secrets` the log must scrub, and how the calls bill.
// It throws for a run that already has a session. `close` returns the run's final totals and
// throws for a run that has none. `onUsage` receives the running totals after each call.
export type ModelAccessPort = {
  open: (input: { runId: number; onUsage: (usage: ModelUsage) => void }) => {
    env: Record<string, string>;
    billing: 'api_key';
    secrets: string[];
  };
  close: (input: { runId: number }) => Promise<ModelUsage>;
};

// What outlives the runs behind a ModelAccessPort. The worker starts it before its first claim
// and stops it after the last run has closed its session.
export type ModelAccessHost = { start: () => Promise<void>; stop: () => Promise<void> };

export type RunLogPort = { open: (input: { path: string }) => RunLog };

// A null `runId` or `workerId` means the label was missing or not a plain value.
export type ManagedContainer = { name: string; runId: number | null; workerId: string | null };

// Only ever sees this instance's containers. `remove` takes names listManaged returned; an
// adapter skips any that is not a plain docker name and refuses the call for a name the worker
// never gives its containers.
export type ContainerJanitorPort = {
  listManaged: () => Promise<ManagedContainer[]>;
  remove: (input: { names: string[] }) => Promise<void>;
};

// Whether a container from the agent image sees what the worker writes under the workspaces
// directory. A Docker VM without that host mount shows an empty directory instead, and the agent's
// watchdog would end every run. Rejects with a code, never docker's text.
export type MountCheckPort = { check: () => Promise<void> };

export type RunPorts = {
  workspace: WorkspacePort;
  sandbox: SandboxPort;
  git: GitPort;
  github: GithubPort;
  modelAccess: ModelAccessPort;
  janitor: ContainerJanitorPort;
  mountCheck: MountCheckPort;
  log: RunLogPort;
};
