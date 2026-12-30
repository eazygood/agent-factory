export type PullRequestState = {
  number: number;
  url: string;
  state: 'open' | 'closed';
  merged: boolean;
};

// 'unknown' is GitHub still working out whether the pull request merges, which it does lazily
// after the base moves; the answer comes on a later request.
export type PullRequestMergeStatus = 'conflicting' | 'mergeable' | 'unknown' | 'closed';

// 'pending' covers a check still running and a commit with no checks at all: neither is an
// answer. 'closed' is a pull request that is no longer open. Failed is every check run completed
// with at least one that did not succeed; passed is every one completed and none failed.
export type PullRequestChecks = 'failed' | 'passed' | 'pending' | 'closed';
