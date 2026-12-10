import { INT4_MAX } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { ISSUE_BODY_SNAPSHOT_MAX_LENGTH } from '../../src/entities/github-webhook.ts';
import { InvalidWebhookPayloadError } from '../../src/errors/errors.ts';
import { parseGithubWebhook } from '../../src/routes/schemas/github-webhook.ts';

const TITLE_MAX_LENGTH = 256;
const LABELS_MAX_COUNT = 100;
const OVERSIZED_BODY_LENGTH = 70_000;
const OVERSIZED_LABEL_COUNT = 120;

const labeled = (overrides: Record<string, unknown> = {}) => ({
  action: 'labeled',
  label: { name: 'factory' },
  sender: { login: 'Factory-Owner' },
  repository: { id: 101, name: 'async-utils', owner: { login: 'demo' } },
  issue: {
    number: 12,
    title: 'Preserve input order in mapLimit',
    body: 'Keep the order.',
    labels: [{ name: 'factory' }, { name: 'bug' }],
  },
  ...overrides,
});

const withIssue = (issue: Record<string, unknown>) => ({
  ...labeled().issue,
  ...issue,
});

const parseLabeled = (payload: unknown) =>
  parseGithubWebhook({ event: 'issues', rawBody: Buffer.from(JSON.stringify(payload)) });

const issueOf = (payload: unknown) => {
  const { webhook } = parseLabeled(payload);
  if (webhook.kind !== 'issue_labeled') {
    throw new Error(`expected issue_labeled, got ${webhook.kind}`);
  }
  return webhook.issue;
};

describe('parseGithubWebhook issues.labeled', () => {
  it('reads the repository, the label, the lowercased sender and the issue', () => {
    expect(parseLabeled(labeled())).toEqual({
      action: 'labeled',
      webhook: {
        kind: 'issue_labeled',
        repository: { githubId: 101, owner: 'demo', name: 'async-utils' },
        label: 'factory',
        sender: 'factory-owner',
        issue: {
          number: 12,
          title: 'Preserve input order in mapLimit',
          body: 'Keep the order.',
          labels: ['factory', 'bug'],
        },
      },
    });
  });

  it('keeps a null body as null', () => {
    expect(issueOf(labeled({ issue: withIssue({ body: null }) })).body).toBeNull();
  });

  it('removes NUL from the body and cuts it to the snapshot limit', () => {
    const body = `a\u0000b${'x'.repeat(OVERSIZED_BODY_LENGTH)}`;
    const snapshot = issueOf(labeled({ issue: withIssue({ body }) }));

    expect(snapshot.body).not.toContain('\u0000');
    expect(snapshot.body).toHaveLength(ISSUE_BODY_SNAPSHOT_MAX_LENGTH);
    expect(snapshot.body?.startsWith('abx')).toBe(true);
  });

  it('removes NUL from the title and cuts it to 256 characters', () => {
    const title = `t\u0000${'y'.repeat(TITLE_MAX_LENGTH * 2)}`;
    const snapshot = issueOf(labeled({ issue: withIssue({ title }) }));

    expect(snapshot.title).toBe(`t${'y'.repeat(TITLE_MAX_LENGTH - 1)}`);
  });

  it('keeps the first 100 labels', () => {
    const labels = Array.from({ length: OVERSIZED_LABEL_COUNT }, (_, index) => ({
      name: `label-${index}`,
    }));
    const snapshot = issueOf(labeled({ issue: withIssue({ labels }) }));

    expect(snapshot.labels).toHaveLength(LABELS_MAX_COUNT);
    expect(snapshot.labels[0]).toBe('label-0');
    expect(snapshot.labels.at(-1)).toBe(`label-${LABELS_MAX_COUNT - 1}`);
  });

  it('removes NUL from label names and drops the ones left empty', () => {
    const labels = [{ name: 'bu\u0000g' }, { name: '\u0000' }, { name: '' }, { name: 'ok' }];

    expect(issueOf(labeled({ issue: withIssue({ labels }) })).labels).toEqual(['bug', 'ok']);
  });

  it('counts only the labels that survive when it takes the first 100', () => {
    const labels = [
      ...Array.from({ length: LABELS_MAX_COUNT }, () => ({ name: '' })),
      { name: 'kept' },
    ];

    expect(issueOf(labeled({ issue: withIssue({ labels }) })).labels).toEqual(['kept']);
  });

  it('never leaves a lone surrogate in stored text', () => {
    const title = `${'z'.repeat(TITLE_MAX_LENGTH - 1)}\u{1F600}`;
    const body = 'before\ud800after';
    const snapshot = issueOf(labeled({ issue: withIssue({ title, body }) }));

    expect(snapshot.title.isWellFormed()).toBe(true);
    expect(snapshot.body?.isWellFormed()).toBe(true);
  });

  it('lowercases a sender and accepts a bot account', () => {
    const { webhook } = parseLabeled(labeled({ sender: { login: 'Factory-App[bot]' } }));

    expect(webhook).toMatchObject({ kind: 'issue_labeled', sender: 'factory-app[bot]' });
  });

  it('keeps working when GitHub adds fields we do not read', () => {
    const payload = labeled({
      organization: { login: 'demo' },
      issue: withIssue({ user: { login: 'x' }, reactions: { total_count: 3 } }),
      label: { name: 'factory', color: 'ededed' },
    });

    expect(parseLabeled(payload).webhook).toMatchObject({
      kind: 'issue_labeled',
      label: 'factory',
    });
  });

  it('keeps the label name as sent so the caller can compare it case-insensitively', () => {
    expect(parseLabeled(labeled({ label: { name: 'Factory' } })).webhook).toMatchObject({
      label: 'Factory',
    });
  });
});

describe('parseGithubWebhook issues.labeled rejections', () => {
  it.each([
    ['an issue without a number', { issue: withIssue({ number: undefined }) }],
    ['an issue number of zero', { issue: withIssue({ number: 0 }) }],
    ['an issue number past int4', { issue: withIssue({ number: INT4_MAX + 1 }) }],
    ['a fractional issue number', { issue: withIssue({ number: 1.5 }) }],
    ['a title that is not text', { issue: withIssue({ title: 5 }) }],
    ['a missing body', { issue: withIssue({ body: undefined }) }],
    ['a body that is not text', { issue: withIssue({ body: ['x'] }) }],
    ['labels that are not a list', { issue: withIssue({ labels: 'bug' }) }],
    ['a label without a name', { issue: withIssue({ labels: [{}] }) }],
    ['a missing issue', { issue: undefined }],
    ['a missing label', { label: undefined }],
    ['a label name that is not text', { label: { name: 3 } }],
    ['a missing sender', { sender: undefined }],
    ['a sender with a space', { sender: { login: 'two words' } }],
    ['a sender with a NUL', { sender: { login: 'owner\u0000' } }],
    ['a repository without an id', { repository: { ...labeled().repository, id: undefined } }],
    [
      'a repository owner with a NUL',
      { repository: { ...labeled().repository, owner: { login: 'a\u0000' } } },
    ],
    ['a repository name with a slash', { repository: { ...labeled().repository, name: 'a/b' } }],
    ['a repository without an owner', { repository: { id: 1, name: 'x' } }],
  ])('rejects %s', (_label, overrides) => {
    expect(() => parseLabeled(labeled(overrides))).toThrow(InvalidWebhookPayloadError);
  });
});
