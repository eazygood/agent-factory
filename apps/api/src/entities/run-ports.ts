import type { GithubCheckFixPort } from './github-check-fix-port.ts';
import type { ContainerJanitorPort } from './container-janitor-port.ts';
import type { GitRoundPort } from './git-round-port.ts';
import type {
  PullRequestChecks,
  PullRequestMergeStatus,
  PullRequestState,
} from './github-pull-request-types.ts';
import type { GithubConversationPort } from './github-conversation-port.ts';
import type { SessionClosed } from './model-session.ts';
import type { ModelUsage } from './model-usage.ts';
import type { RunLog } from './run-log.ts';
import type { GatePort, RunIsolation } from './run-isolation.ts';
import type { MeteredCall, RunTracingPort } from './run-tracing.ts';
import type { WorkspacePort } from './workspace-port.ts';
export type { ContainerJanitorPort, ManagedContainer } from './container-janitor-port.ts';
export type { SessionClosed, SessionRefusal } from './model-session.ts';

// Bounds for one call. The manager passes the run's signal; whoever implements the port owns
// the timeout, so a stuck clone or push cannot hold the lease.
export type CallLimits = { signal?: AbortSignal | undefined; timeoutMs?: number | undefined };

// `rawOutputTail` is the end of the check's output as the run log shows it, and nothing is scrubbed
// from it: the caller redacts it before it goes anywhere but the log.
export type CheckResult = { exitCode: number | null; timedOut: boolean; rawOutputTail: string };

// The sandbox runs nothing on the host. A killed container is the adapter's business: it kills
// on `signal`, so the port has no kill of its own.
export type SandboxPort = {
  // `checkoutPath` is the check checkout: base plus the patch, never the session checkout.
  runCheck: (input: {
    runId: number;
    checkoutPath: string;
    command: string;
    timeoutMs: number;
    signal: AbortSignal;
    writeLog: (line: string) => void;
    isolation: RunIsolation;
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

export type GitPort = GitRoundPort & {
  cloneBranch: (
    input: { url: string; branch: string; dir: string; token: string } & CallLimits,
  ) => Promise<void>;
  // The branch is cut from `startPoint` when given, else from HEAD. A start point that is not a
  // commit in the clone must reject and create nothing.
  createBranch: (
    input: { dir: string; branch: string; startPoint?: string } & CallLimits,
  ) => Promise<void>;
  headCommit: (input: { dir: string } & CallLimits) => Promise<string>;
  // The file as `commit` has it, or null when it has none. Any other failure rejects.
  readFileAtCommit: (
    input: { dir: string; commit: string; path: string } & CallLimits,
  ) => Promise<string | null>;
  // Over-reports paths on purpose, so it is a refusal test and never a list of what changed.
  exportPatchPaths: (input: { patch: string }) => string[];
  // The paths that differ between the commits `base` and `head`, which is any revision git knows.
  changedPaths: (
    input: { dir: string; base: string; head: string } & CallLimits,
  ) => Promise<string[]>;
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

export type IssueSnapshot = { title: string; body: string | null; state: 'open' | 'closed' };

export type GithubPort = GithubConversationPort &
  GithubCheckFixPort & {
    mintInstallationToken: (
      input: { installationId: number; repo: string } & CallLimits,
    ) => Promise<string>;
    // Needed because nothing stores a repo's default branch yet.
    fetchDefaultBranch: (input: { token: string; repo: string } & CallLimits) => Promise<string>;
    // The author of the bot's commits. The adapter keeps one successful answer for the process,
    // so asking for it again costs no request.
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
    // The newest pull request, of any state, whose head is `branch` in this repository; null when
    // the branch never had one.
    findPullRequestByBranch: (
      input: { token: string; repo: string; branch: string } & CallLimits,
    ) => Promise<PullRequestState | null>;
    // Only conflicts with the base count: a pull request that is behind it, or blocked by checks
    // or reviews, is 'mergeable' here.
    fetchPullRequestMergeStatus: (
      input: { token: string; repo: string; number: number } & CallLimits,
    ) => Promise<PullRequestMergeStatus>;
    // Check runs of the latest commit, for a pull request that conflicts or not alike.
    fetchPullRequestChecks: (
      input: { token: string; repo: string; number: number } & CallLimits,
    ) => Promise<PullRequestChecks>;
    // Replaces the description; `reopen` also moves a closed pull request back to open.
    updatePullRequest: (
      input: {
        token: string;
        repo: string;
        number: number;
        body: string;
        reopen: boolean;
      } & CallLimits,
    ) => Promise<void>;
    // Rejects a number that names a pull request, so a run never works from one as if it were an
    // issue.
    fetchIssue: (
      input: { token: string; repo: string; number: number } & CallLimits,
    ) => Promise<IssueSnapshot>;
  };

// How a run reaches its model. `open` is synchronous and gives the agent what it needs to call
// the model: `env` for its container, the `secrets` the log must scrub, and how the calls bill.
// `allowance` is required, so a forgotten one cannot be an unlimited session. `open` throws for
// a run that already has a session. `close` returns the final totals and the refusal, if any, and
// throws for a run that has none. `onUsage` gets the totals after each call, `onCall` the call.
export type ModelAccessPort = {
  open: (input: {
    runId: number;
    allowance: number;
    onUsage: (usage: ModelUsage) => void;
    onCall: (call: MeteredCall) => void;
  }) => {
    env: Record<string, string>;
    billing: 'api_key';
    secrets: string[];
  };
  close: (input: { runId: number }) => Promise<SessionClosed>;
};

// What outlives the runs behind a ModelAccessPort. The worker starts it before its first claim
// and stops it after the last run has closed its session.
export type ModelAccessHost = { start: () => Promise<void>; stop: () => Promise<void> };

export type RunLogPort = { open: (input: { path: string }) => RunLog };

// Whether a container from the agent image sees what the worker writes under the workspaces
// directory. A Docker VM without that host mount shows an empty directory instead, and the agent's
// watchdog would end every run. Rejects with a code, never docker's text.
export type MountCheckPort = { check: () => Promise<void> };

export type RunPorts = {
  workspace: WorkspacePort;
  sandbox: SandboxPort;
  gate: GatePort;
  git: GitPort;
  github: GithubPort;
  modelAccess: ModelAccessPort;
  janitor: ContainerJanitorPort;
  mountCheck: MountCheckPort;
  log: RunLogPort;
  tracing: RunTracingPort;
};
