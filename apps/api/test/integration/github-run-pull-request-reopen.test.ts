import { describe, expect, it } from 'vitest';

import { GithubRequestError } from '../../src/errors/github-request-error.ts';
import type { GithubPort } from '../../src/entities/run-ports.ts';
import { fakePullRequests } from '../support/fake-pull-requests.ts';
import { recordingWaits } from '../support/fake-waits.ts';
import { runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { BACKOFF_MS } from '../support/publish-retry-fixtures.ts';
import { BRANCH } from '../support/publish-branch-fixtures.ts';

const CLOSED_NUMBER = 7;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVER_ERROR = 500;

// Only a 422 says the branch is gone for good; any other failure of the reopen may pass.
describe('workClaimedHeadlessRun: a reopen that fails for another reason than a gone branch', () => {
  const db = useMigratedDatabase();

  it.each([HTTP_FORBIDDEN, HTTP_SERVER_ERROR])(
    'is tried again after a %s, and opens no new pull request',
    async (status) => {
      const waits = recordingWaits();
      const github = fakePullRequests({
        existing: [
          { number: CLOSED_NUMBER, head: BRANCH, state: 'closed', merged: false, body: 'older' },
        ],
      });
      let reopens = 0;
      const updatePullRequest: GithubPort['updatePullRequest'] = (input) => {
        reopens += 1;

        return reopens === 1
          ? Promise.reject(new GithubRequestError({ status, method: 'PATCH', path: '/pulls/7' }))
          : github.github.updatePullRequest!(input);
      };
      const { run, events, fake } = await runScenario({
        db,
        ports: { github: { ...github.github, updatePullRequest } },
        waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
      });

      expect(run).toMatchObject({ status: 'succeeded', pullRequestNumber: CLOSED_NUMBER });
      expect(waits.delays).toEqual([BACKOFF_MS[0]]);
      expect(fake.inputsOf('github.updatePullRequest')).toHaveLength(2);
      expect(fake.inputsOf('github.openPullRequest')).toEqual([]);
      expect(github.stored).toMatchObject([{ number: CLOSED_NUMBER, state: 'open' }]);
      expect(
        events.filter(({ type }) => type.startsWith('pull_request')).map(({ type }) => type),
      ).toEqual(['pull_request_reopened']);
    },
  );
});
