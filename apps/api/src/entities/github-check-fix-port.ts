import type { FailedCheckLog } from './check-fix.ts';
import type { CallLimits } from './run-ports.ts';

type PullRequestRef = { token: string; repo: string; number: number };

// The failed check runs of the pull request's latest commit, at most MAX_FAILED_CHECKS, with the
// end of each job log. Names and logs are GitHub's text, untrusted and not yet redacted.
export type GithubCheckFixPort = {
  fetchFailedChecks: (input: PullRequestRef & CallLimits) => Promise<FailedCheckLog[]>;
  commentOnPullRequest: (input: PullRequestRef & { body: string } & CallLimits) => Promise<void>;
};
