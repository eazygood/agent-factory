import { MAX_AGENT_SESSIONS, WORKER_STOPPED_MESSAGE } from './run-constants.ts';

// Every reason a run can fail, as fixed text. Nothing an agent, git or GitHub says may reach the
// timeline, so a failure is always one of these.
export const RUN_FAILURES = {
  noChecks: 'No checks configured for this repo',
  cloneFailed: 'Could not clone the repository',
  agentLimit: 'The agent hit its time or turn limit',
  agentError: 'The agent stopped with an error',
  checkFailed: ({
    name,
    exitCode,
  }: {
    name: string;
    exitCode: number;
  }): `Check "${string}" failed (exit ${number})` => `Check "${name}" failed (exit ${exitCode})`,
  checkTimedOut: ({ name }: { name: string }): `Check "${string}" timed out` =>
    `Check "${name}" timed out`,
  checkNotRun: ({ name }: { name: string }): `Check "${string}" could not run` =>
    `Check "${name}" could not run`,
  nothingChanged: 'The agent changed nothing',
  githubDirChanged: 'The agent changed files under .github/',
  protectedPathChanged: 'The agent changed a protected file',
  gateFailed: 'Could not start the network gate',
  gateDown: 'The network gate stopped',
  hostRefusedNote: 'A request to a host outside the allowlist was refused; see the run log',
  publishFailed: 'Publishing to GitHub failed',
  gaveUp: `Gave up after ${MAX_AGENT_SESSIONS} agent sessions`,
  foreignCommits: "The branch has commits the factory didn't make",
  issueClosed: 'The issue is closed on GitHub',
  reviewRoundOnBranch:
    'The pull request has a requested-changes or conflict round. Close it to start over, or request changes on it.',
  reviewBranchMoved: 'The branch changed after the review. Request changes again.',
  reviewPullRequestClosed: 'The pull request is no longer open',
  reviewProtectedPath: 'The pull request already changes a protected file',
  reviewDiffUnusable: 'The pull request diff is too large or not plain text',
  conflictNotShowable: 'A conflict is in a binary, deleted or renamed file. Resolve it by hand.',
  conflictMarkersLeft: 'Conflict markers were left in the code',
  conflictBranchMoved: 'The branch changed while conflicts were being resolved. Try again.',
  reviewTooLong: 'The review is too long to pass to the agent',
  workerStopped: WORKER_STOPPED_MESSAGE,
  stoppedByOperator: 'Stopped by the operator',
  runCapReached: ({ cap }: { cap: number }): `The run reached its $${string} spending limit` =>
    `The run reached its $${cap.toFixed(2)} spending limit`,
  // A session needs a minimum, so a cap can refuse one while some of it is still unspent.
  runCapNoRoom: ({
    cap,
  }: {
    cap: number;
  }): `Too little of the run's $${string} spending limit is left for another session` =>
    `Too little of the run's $${cap.toFixed(2)} spending limit is left for another session`,
  repoBudgetUsedUp: "The repository's monthly budget is used up",
  unpricedModel: "The agent's model has no price, so its cost can't be counted",
  sessionShareReached: "The session reached its share of the run's spending limit",
} as const;

type TextOf<Entry> = Entry extends (...args: never[]) => infer Text ? Text : Entry;

// The text of any failure above: a fixed one, or one a check's name and exit code fill in. A type
// that accepts only these keeps agent or check text out of the trusted part of a prompt.
export type RunFailureText = TextOf<(typeof RUN_FAILURES)[keyof typeof RUN_FAILURES]>;
