import { describe, expect, it } from 'vitest';

import { InvalidWebhookPayloadError } from '../../src/errors/errors.ts';
import {
  GithubWebhookHeadersSchema,
  parseGithubWebhook,
} from '../../src/routes/schemas/github-webhook.ts';

const ACTION_MAX_LENGTH = 40;
const DELIVERY_ID_MAX_LENGTH = 64;
const EVENT_MAX_LENGTH = 40;
const DELIVERY_ID = '72d3162e-cc78-11e3-81ab-4c9367dc0958';
const NESTING_DEPTH = 200_000;

const parse = ({ event, payload }: { event: string; payload: unknown }) =>
  parseGithubWebhook({ event, rawBody: Buffer.from(JSON.stringify(payload)) });

const parseText = ({ event, text }: { event: string; text: string }) =>
  parseGithubWebhook({ event, rawBody: Buffer.from(text) });

const thrownBy = (attempt: () => unknown): unknown => {
  try {
    attempt();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('parseGithubWebhook bodies', () => {
  it.each([
    ['text that is not JSON', 'not json'],
    ['an empty body', ''],
    ['an array', '[]'],
    ['null', 'null'],
    ['a string', '"installation"'],
    ['a number', '42'],
    ['a truncated object', '{"action":"created"'],
    ['a deeply nested array', '['.repeat(NESTING_DEPTH) + ']'.repeat(NESTING_DEPTH)],
  ])('rejects %s', (_label, text) => {
    expect(() => parseText({ event: 'push', text })).toThrow(InvalidWebhookPayloadError);
  });

  it.each([
    ['a long action', { action: 'a'.repeat(ACTION_MAX_LENGTH + 1) }],
    ['a numeric action', { action: 7 }],
    ['an action with a NUL', { action: 'labe\u0000led' }],
  ])('rejects %s even for an event it would ignore', (_label, payload) => {
    expect(() => parse({ event: 'push', payload })).toThrow(InvalidWebhookPayloadError);
  });

  it('accepts an action of exactly the limit, and an absent or null one as null', () => {
    const action = 'a'.repeat(ACTION_MAX_LENGTH);

    expect(parse({ event: 'push', payload: { action } }).action).toBe(action);
    expect(parse({ event: 'push', payload: {} }).action).toBeNull();
    expect(parse({ event: 'push', payload: { action: null } }).action).toBeNull();
  });

  it('survives __proto__ keys without polluting anything', () => {
    const rawBody = Buffer.from(
      '{"__proto__":{"polluted":true},"action":"created","installation":{"id":7,"__proto__":{"polluted":true},"account":{"login":"a"}}}',
    );

    expect(parseGithubWebhook({ event: 'installation', rawBody }).webhook).toMatchObject({
      kind: 'installation_added',
      installationId: 7,
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('puts neither payload text nor a parser message in the error', () => {
    const attempts = [
      () => parseText({ event: 'push', text: 'SECRET-not-json' }),
      () => parseText({ event: 'push', text: '["SECRET-array"]' }),
      () =>
        parse({ event: 'installation', payload: { action: 'created', installation: 'SECRET' } }),
    ];

    for (const attempt of attempts) {
      const error = thrownBy(attempt);

      expect(error).toBeInstanceOf(InvalidWebhookPayloadError);
      expect(error).toMatchObject({ code: 'invalid_request', statusCode: 400, cause: undefined });
      expect((error as Error).message).not.toContain('SECRET');
    }
  });
});

describe('GithubWebhookHeadersSchema', () => {
  const headers = { 'x-github-event': 'issues', 'x-github-delivery': DELIVERY_ID };

  it('accepts the two headers and keeps the others', () => {
    const parsed = GithubWebhookHeadersSchema.parse({
      ...headers,
      'user-agent': 'GitHub-Hookshot',
    });

    expect(parsed).toMatchObject({ ...headers, 'user-agent': 'GitHub-Hookshot' });
  });

  it('accepts the longest event and delivery id', () => {
    const longest = {
      'x-github-event': 'e'.repeat(EVENT_MAX_LENGTH),
      'x-github-delivery': 'd'.repeat(DELIVERY_ID_MAX_LENGTH),
    };

    expect(GithubWebhookHeadersSchema.safeParse(longest).success).toBe(true);
    expect(
      GithubWebhookHeadersSchema.safeParse({
        ...headers,
        'x-github-event': 'installation_repositories',
      }).success,
    ).toBe(true);
  });

  it.each([
    [
      'a delivery id of 65 characters',
      { 'x-github-delivery': 'd'.repeat(DELIVERY_ID_MAX_LENGTH + 1) },
    ],
    ['an empty delivery id', { 'x-github-delivery': '' }],
    ['a delivery id with a space', { 'x-github-delivery': 'abc def' }],
    ['a missing delivery id', { 'x-github-delivery': undefined }],
    ['an uppercase event', { 'x-github-event': 'Issues' }],
    ['an event with a dot', { 'x-github-event': 'issues.labeled' }],
    ['an event past the column length', { 'x-github-event': 'e'.repeat(EVENT_MAX_LENGTH + 1) }],
    ['an empty event', { 'x-github-event': '' }],
    ['a missing event', { 'x-github-event': undefined }],
    ['a repeated event header', { 'x-github-event': ['issues', 'push'] }],
  ])('rejects %s', (_label, override) => {
    expect(GithubWebhookHeadersSchema.safeParse({ ...headers, ...override }).success).toBe(false);
  });
});
