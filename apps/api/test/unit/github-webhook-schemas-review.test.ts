import { describe, expect, it } from 'vitest';

import { InvalidWebhookPayloadError } from '../../src/errors/errors.ts';
import { parseGithubWebhook } from '../../src/routes/schemas/github-webhook.ts';

const FACTORY_REF = 'factory/issue-7';
const COMMIT = 'a1'.repeat(20);
const REVIEW_ID = 2_500_000_000;

const submitted = ({
  review = {},
  ref = FACTORY_REF,
  state = 'open',
}: { review?: Record<string, unknown>; ref?: string; state?: string } = {}) => ({
  action: 'submitted',
  review: { id: REVIEW_ID, state: 'changes_requested', commit_id: COMMIT, body: 'x', ...review },
  pull_request: { number: 42, state, head: { ref } },
  repository: { id: 501 },
  sender: { login: 'Octo-Cat' },
});

const parse = (payload: unknown) =>
  parseGithubWebhook({
    event: 'pull_request_review',
    rawBody: Buffer.from(JSON.stringify(payload)),
  }).webhook;

describe('parseGithubWebhook pull_request_review.submitted', () => {
  it('reads a request for changes on a factory pull request', () => {
    expect(parse(submitted())).toEqual({
      kind: 'pull_request_review',
      repoGithubId: 501,
      number: 42,
      headRef: FACTORY_REF,
      sender: 'octo-cat',
      review: { id: REVIEW_ID, commit: COMMIT },
    });
  });

  it.each([
    ['an approval', submitted({ review: { state: 'approved' } })],
    ['a comment', submitted({ review: { state: 'commented' } })],
    ['a closed pull request', submitted({ state: 'closed' })],
    ['another branch', submitted({ ref: 'feature/add-thing' })],
  ])('ignores %s', (_label, payload) => {
    expect(parse(payload)).toEqual({ kind: 'ignored' });
  });

  it.each([
    ['a short commit', { commit_id: 'abc123' }],
    ['a commit that is not hex', { commit_id: 'z'.repeat(40) }],
    ['a missing commit', { commit_id: undefined }],
    ['a missing id', { id: undefined }],
  ])('rejects %s', (_label, review) => {
    expect(() => parse(submitted({ review }))).toThrow(InvalidWebhookPayloadError);
  });
});
