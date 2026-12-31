import { INT4_MAX } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { InvalidWebhookPayloadError } from '../../src/errors/errors.ts';
import { parseGithubWebhook } from '../../src/routes/schemas/github-webhook.ts';

const FACTORY_REF = 'factory/issue-5';
const FACTORY_PREFIX = 'factory/issue-';
const HEAD_COMMIT = 'a'.repeat(40);
const HEAD_REF_MAX_LENGTH = 255;

const pullRequest = (overrides: Record<string, unknown> = {}) => ({
  number: 7,
  merged: true,
  head: { ref: FACTORY_REF, sha: HEAD_COMMIT },
  ...overrides,
});

const closed = (overrides: Record<string, unknown> = {}) => ({
  action: 'closed',
  number: 7,
  pull_request: pullRequest(),
  repository: { id: 501, name: 'alpha', owner: { login: 'demo' } },
  ...overrides,
});

const closedWith = (overrides: Record<string, unknown>) =>
  closed({ pull_request: pullRequest(overrides) });

const closedFrom = ({ ref, merged = true }: { ref: unknown; merged?: boolean }) =>
  closedWith({ merged, head: { ref, sha: HEAD_COMMIT } });

const parseClosed = (payload: unknown) =>
  parseGithubWebhook({ event: 'pull_request', rawBody: Buffer.from(JSON.stringify(payload)) });

const rejectionOf = (payload: unknown) => {
  try {
    parseClosed(payload);
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('parseGithubWebhook pull_request.closed', () => {
  it.each([
    ['merged', true],
    ['closed without merging', false],
  ])('reads a factory pull request that was %s', (_label, merged) => {
    expect(parseClosed(closedFrom({ ref: FACTORY_REF, merged }))).toEqual({
      action: 'closed',
      webhook: {
        kind: 'pull_request_closed',
        repoGithubId: 501,
        number: 7,
        merged,
        headRef: FACTORY_REF,
        headCommit: HEAD_COMMIT,
      },
    });
  });

  it.each([
    ['a feature branch', 'feature/add-thing'],
    ['the default branch', 'main'],
    ['a different case', 'Factory/issue-5'],
    ['a prefix in the middle', 'x-factory/issue-5'],
    ['a similar prefix', 'factory/issues-5'],
    ['an empty ref', ''],
  ])('ignores a pull request from %s', (_label, ref) => {
    expect(parseClosed(closedFrom({ ref }))).toEqual({
      action: 'closed',
      webhook: { kind: 'ignored' },
    });
  });

  it.each(['opened', 'reopened', 'synchronize', 'labeled'])(
    'ignores pull_request.%s without reading it',
    (action) => {
      const { webhook } = parseClosed({ action, pull_request: 'not even an object' });

      expect(webhook).toEqual({ kind: 'ignored' });
    },
  );

  it('keeps the head ref exactly as sent', () => {
    const ref = `${FACTORY_PREFIX}5-run-3-Ünï`;

    expect(parseClosed(closedFrom({ ref })).webhook).toMatchObject({ headRef: ref });
  });

  it('keeps working when GitHub adds fields we do not read', () => {
    const payload = closed({
      sender: { login: 'someone' },
      repository: { id: 501, private: true, owner: {} },
      pull_request: pullRequest({
        title: 'x',
        user: { login: 'bot' },
        head: { ref: FACTORY_REF, sha: HEAD_COMMIT, label: 'x' },
      }),
    });

    expect(parseClosed(payload).webhook).toMatchObject({ kind: 'pull_request_closed', number: 7 });
  });

  it('reads the number from the pull request, not the envelope', () => {
    const payload = closed({ number: 99, pull_request: pullRequest({ number: 8 }) });

    expect(parseClosed(payload).webhook).toMatchObject({ number: 8 });
  });
});

describe('parseGithubWebhook pull_request.closed head ref limits', () => {
  it('accepts a ref of exactly the limit', () => {
    const ref = `${FACTORY_PREFIX}${'x'.repeat(HEAD_REF_MAX_LENGTH - FACTORY_PREFIX.length)}`;

    expect(parseClosed(closedFrom({ ref })).webhook).toMatchObject({ headRef: ref });
  });

  it.each([
    ['a factory ref over the limit', `${FACTORY_PREFIX}${'x'.repeat(HEAD_REF_MAX_LENGTH)}`],
    ['another ref over the limit', 'y'.repeat(HEAD_REF_MAX_LENGTH + 1)],
    ['a factory ref with a NUL', `${FACTORY_PREFIX}5\u0000-run-3`],
    ['another ref with a NUL', 'feature/\u0000'],
  ])('rejects %s, and the message never carries it', (_label, ref) => {
    const error = rejectionOf(closedFrom({ ref }));

    expect(error).toBeInstanceOf(InvalidWebhookPayloadError);
    expect((error as Error).message).toBe('Webhook payload is invalid at pull_request.head.ref');
  });
});

describe('parseGithubWebhook pull_request.closed rejections', () => {
  it.each([
    ['a missing pull request', closed({ pull_request: undefined })],
    ['a pull request that is not an object', closed({ pull_request: 'x' })],
    ['a missing number', closedWith({ number: undefined })],
    ['a number of zero', closedWith({ number: 0 })],
    ['a negative number', closedWith({ number: -3 })],
    ['a fractional number', closedWith({ number: 1.5 })],
    ['a number past int4', closedWith({ number: INT4_MAX + 1 })],
    ['a number that is text', closedWith({ number: '7' })],
    ['a missing merged flag', closedWith({ merged: undefined })],
    ['a merged flag that is text', closedWith({ merged: 'true' })],
    ['a null merged flag', closedWith({ merged: null })],
    ['a missing head', closedWith({ head: undefined })],
    ['a head without a ref', closedWith({ head: { sha: HEAD_COMMIT } })],
    ['a ref that is not text', closedWith({ head: { ref: 5, sha: HEAD_COMMIT } })],
    ['a head without a commit', closedWith({ head: { ref: FACTORY_REF } })],
    ['a commit that is not a hash', closedWith({ head: { ref: FACTORY_REF, sha: 'main' } })],
    ['a missing repository', closed({ repository: undefined })],
    ['a repository without an id', closed({ repository: { name: 'alpha' } })],
    ['a repository id of zero', closed({ repository: { id: 0 } })],
    ['a fractional repository id', closed({ repository: { id: 2.5 } })],
    ['a repository id that is text', closed({ repository: { id: '501' } })],
    [
      'an unreadable payload on a branch that is not ours',
      closedWith({
        merged: undefined,
        head: { ref: 'feature/x', sha: HEAD_COMMIT },
      }),
    ],
  ])('rejects %s', (_label, payload) => {
    expect(() => parseClosed(payload)).toThrow(InvalidWebhookPayloadError);
  });
});
