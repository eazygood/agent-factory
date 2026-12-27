import { describe, expect, it } from 'vitest';

import { parseGithubWebhook } from '../../src/routes/schemas/github-webhook.ts';

const REPO_ID = 101;
const ISSUE_NUMBER = 12;

const parse = ({ action, stateReason }: { action: string; stateReason?: unknown }) =>
  parseGithubWebhook({
    event: 'issues',
    rawBody: Buffer.from(
      JSON.stringify({
        action,
        repository: { id: REPO_ID },
        issue: { number: ISSUE_NUMBER, state_reason: stateReason },
      }),
    ),
  }).webhook;

describe('parseGithubWebhook issues.closed and issues.reopened', () => {
  it.each(['completed', 'not_planned', 'duplicate'])('keeps the known reason %s', (reason) => {
    expect(parse({ action: 'closed', stateReason: reason })).toEqual({
      kind: 'issue_closed',
      repoGithubId: REPO_ID,
      issueNumber: ISSUE_NUMBER,
      reason,
    });
  });

  it.each([undefined, null, 'reopened', 'something <b>else</b>'])(
    'reads %s as no reason',
    (reason) => {
      expect(parse({ action: 'closed', stateReason: reason })).toMatchObject({ reason: null });
    },
  );

  it('reads a reopen', () => {
    expect(parse({ action: 'reopened' })).toEqual({
      kind: 'issue_reopened',
      repoGithubId: REPO_ID,
      issueNumber: ISSUE_NUMBER,
    });
  });
});
