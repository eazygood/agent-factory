import { MAX_AGENT_SESSIONS, WORKER_STOPPED_MESSAGE } from './run-constants.ts';

// Every reason a run can fail, as fixed text. Nothing an agent, git or GitHub says may reach the
// timeline, so a failure is always one of these.
export const RUN_FAILURES = {
  noChecks: 'No checks configured for this repo',
  cloneFailed: 'Could not clone the repository',
  agentLimit: 'The agent hit its time or turn limit',
  agentError: 'The agent stopped with an error',
  checkFailed: ({ name, exitCode }: { name: string; exitCode: number }): string =>
    `Check "${name}" failed (exit ${exitCode})`,
  checkTimedOut: ({ name }: { name: string }): string => `Check "${name}" timed out`,
  checkNotRun: ({ name }: { name: string }): string => `Check "${name}" could not run`,
  nothingChanged: 'The agent changed nothing',
  githubDirChanged: 'The agent changed files under .github/',
  publishFailed: 'Publishing to GitHub failed',
  gaveUp: `Gave up after ${MAX_AGENT_SESSIONS} agent sessions`,
  foreignCommits: "The branch has commits the factory didn't make",
  issueClosed: 'The issue is closed on GitHub',
  workerStopped: WORKER_STOPPED_MESSAGE,
  stoppedByOperator: 'Stopped by the operator',
} as const;
