import { GithubRequestError } from '../../src/errors/github-request-error.ts';
import type { GithubPort } from '../../src/entities/run-ports.ts';

const FIRST_NUMBER = 42;
const HTTP_UNPROCESSABLE_ENTITY = 422;

export type StoredPullRequest = {
  number: number;
  head: string;
  state: 'open' | 'closed';
  merged: boolean;
  body: string;
};

const urlOf = ({ number }: { number: number }): string =>
  `https://github.com/factory-owner/gamma/pull/${number}`;

// The pull requests of one repository, with the answers GitHub gives: the newest one for a head,
// a description replaced in place, and a refusal to reopen once the branch is gone.
export const fakePullRequests = ({
  existing = [],
  reopenRefused = false,
}: { existing?: StoredPullRequest[]; reopenRefused?: boolean } = {}) => {
  const stored = [...existing];
  let nextNumber = FIRST_NUMBER;

  const github: Partial<GithubPort> = {
    findPullRequestByBranch: ({ branch }) => {
      const [newest] = stored
        .filter(({ head }) => head === branch)
        .toSorted((first, second) => second.number - first.number);

      return Promise.resolve(newest ? { ...newest, url: urlOf({ number: newest.number }) } : null);
    },
    openPullRequest: ({ head, body }) => {
      const number = nextNumber;

      nextNumber += 1;
      stored.push({ number, head, state: 'open', merged: false, body });

      return Promise.resolve({ number, url: urlOf({ number }) });
    },
    updatePullRequest: ({ number, body, reopen }) => {
      const found = stored.find((pullRequest) => pullRequest.number === number)!;

      if (reopen && reopenRefused) {
        return Promise.reject(
          new GithubRequestError({
            status: HTTP_UNPROCESSABLE_ENTITY,
            method: 'PATCH',
            path: `/repos/factory-owner/gamma/pulls/${number}`,
          }),
        );
      }

      found.body = body;
      found.state = reopen ? 'open' : found.state;

      return Promise.resolve();
    },
  };

  return { github, stored, urlOf };
};
