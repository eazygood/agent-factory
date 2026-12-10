import { describe, expect, it } from 'vitest';

import { InvalidWebhookPayloadError } from '../../src/errors/errors.ts';
import { parseGithubWebhook } from '../../src/routes/schemas/github-webhook.ts';

const MAX_SAFE_INTEGER_PLUS_ONE = 2 ** 53;

const parse = ({ event, payload }: { event: string; payload: unknown }) =>
  parseGithubWebhook({ event, rawBody: Buffer.from(JSON.stringify(payload)) });

const installation = (login = 'Factory-Owner') => ({ id: 7, account: { login } });
const octocat = { id: 11, full_name: 'factory-owner/octocat' };
const hello = { id: 12, full_name: 'Factory-Owner/hello.world_2' };

describe('parseGithubWebhook events', () => {
  it('reads a ping', () => {
    expect(parse({ event: 'ping', payload: { zen: 'Keep it logically awesome.' } })).toEqual({
      action: null,
      webhook: { kind: 'ping' },
    });
  });

  it('reads installation.created with a lowercased account and its repositories', () => {
    const payload = {
      action: 'created',
      installation: installation(),
      repositories: [octocat, hello],
    };

    expect(parse({ event: 'installation', payload })).toEqual({
      action: 'created',
      webhook: {
        kind: 'installation_added',
        installationId: 7,
        accountLogin: 'factory-owner',
        repositories: [
          { githubId: 11, owner: 'factory-owner', name: 'octocat' },
          { githubId: 12, owner: 'Factory-Owner', name: 'hello.world_2' },
        ],
      },
    });
  });

  it('reads installation.created without a repositories list as no repositories', () => {
    const payload = { action: 'created', installation: installation() };

    expect(parse({ event: 'installation', payload }).webhook).toMatchObject({
      kind: 'installation_added',
      repositories: [],
    });
  });

  it('reads installation_repositories.added from repositories_added', () => {
    const payload = {
      action: 'added',
      installation: installation(),
      repositories_added: [octocat],
      repositories_removed: [hello],
    };

    expect(parse({ event: 'installation_repositories', payload }).webhook).toEqual({
      kind: 'installation_added',
      installationId: 7,
      accountLogin: 'factory-owner',
      repositories: [{ githubId: 11, owner: 'factory-owner', name: 'octocat' }],
    });
  });

  it('reads installation.deleted as the whole installation going away', () => {
    const payload = { action: 'deleted', installation: installation() };

    expect(parse({ event: 'installation', payload }).webhook).toEqual({
      kind: 'installation_removed',
      installationId: 7,
      githubIds: null,
    });
  });

  it('reads installation_repositories.removed from repositories_removed', () => {
    const payload = {
      action: 'removed',
      installation: installation(),
      repositories_added: [hello],
      repositories_removed: [octocat, hello],
    };

    expect(parse({ event: 'installation_repositories', payload }).webhook).toEqual({
      kind: 'installation_removed',
      installationId: 7,
      githubIds: [11, 12],
    });
  });

  it.each([
    ['push', { ref: 5, commits: 'nope', repository: [] }],
    ['pull_request', { number: 'one', pull_request: null }],
    ['issues', { action: 'opened', issue: 'garbage', repository: 3, sender: [] }],
    ['installation', { action: 'suspend', installation: 'garbage' }],
  ])('ignores %s without validating anything beyond the action', (event, payload) => {
    expect(parse({ event, payload }).webhook).toEqual({ kind: 'ignored' });
  });

  it('reports the action of an ignored event', () => {
    expect(parse({ event: 'issues', payload: { action: 'opened' } })).toEqual({
      action: 'opened',
      webhook: { kind: 'ignored' },
    });
  });

  it('does not treat an inherited property name as an event', () => {
    expect(parse({ event: 'constructor', payload: { action: 'toString' } }).webhook).toEqual({
      kind: 'ignored',
    });
  });
});

describe('parseGithubWebhook installation payloads', () => {
  const created = { action: 'created', installation: installation(), repositories: [octocat] };

  it('keeps working when GitHub adds fields we do not read', () => {
    const payload = {
      ...created,
      sender: { login: 'x' },
      installation: { ...installation(), extra: 1 },
    };

    expect(parse({ event: 'installation', payload }).webhook).toMatchObject({
      kind: 'installation_added',
      installationId: 7,
    });
  });

  it.each([
    ['an installation without an id', { ...created, installation: { account: { login: 'a' } } }],
    ['an installation without an account', { ...created, installation: { id: 7 } }],
    ['a fractional installation id', { ...created, installation: { ...installation(), id: 1.5 } }],
    ['a zero installation id', { ...created, installation: { ...installation(), id: 0 } }],
    [
      'an installation id past the safe integers',
      { ...created, installation: { ...installation(), id: MAX_SAFE_INTEGER_PLUS_ONE } },
    ],
    ['an account login with a space', { ...created, installation: installation('bad login') }],
    ['an account login with a NUL', { ...created, installation: installation('bad\u0000') }],
    ['a repository without an id', { ...created, repositories: [{ full_name: 'a/b' }] }],
    ['a repository without a full name', { ...created, repositories: [{ id: 1 }] }],
    ['a full name without an owner', { ...created, repositories: [{ id: 1, full_name: 'repo' }] }],
    ['a full name with three parts', { ...created, repositories: [{ id: 1, full_name: 'a/b/c' }] }],
    ['an owner with a dot', { ...created, repositories: [{ id: 1, full_name: 'a.b/c' }] }],
    ['a repo name with a space', { ...created, repositories: [{ id: 1, full_name: 'a/b c' }] }],
    ['a repo name with a NUL', { ...created, repositories: [{ id: 1, full_name: 'a/b\u0000' }] }],
    ['repositories that is not a list', { ...created, repositories: 'all' }],
  ])('rejects %s', (_label, payload) => {
    expect(() => parse({ event: 'installation', payload })).toThrow(InvalidWebhookPayloadError);
  });

  it('rejects a removal without repositories_removed', () => {
    const payload = { action: 'removed', installation: installation() };

    expect(() => parse({ event: 'installation_repositories', payload })).toThrow(
      InvalidWebhookPayloadError,
    );
  });
});
