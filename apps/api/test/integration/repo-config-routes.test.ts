import { ApiErrorBodySchema } from '@agent-factory/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { useApiApp } from '../support/api-app.ts';
import {
  CONFIG_REPO,
  readStoredConfig,
  seedConfigRepo,
  storeConfig,
} from '../support/repo-config-fixtures.ts';

const OWNER = CONFIG_REPO.owner;
const UNKNOWN_REPO_ID = 99_999;
const LONG_AGO = new Date('2020-01-01T00:00:00Z');
const UNIT_CHECK = { name: 'unit', command: 'pnpm test' };
const LINT_CHECK = { name: 'lint', command: 'pnpm lint' };
const MAX_LOGINS = 20;
const MAX_CHECKS = 10;
const MAX_COMMAND_LENGTH = 2000;

const logins = (count: number) => Array.from({ length: count }, (_, index) => `user-${index}`);
const checks = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ name: `check-${index}`, command: 'pnpm test' }));

describe('PATCH /api/repos/:repoId/config', () => {
  const { app } = useApiApp();
  let repoId: number;

  beforeEach(async () => {
    repoId = (await seedConfigRepo({ db: app().db })).id;
  });

  const patch = ({ id = repoId, payload }: { id?: number | string; payload: object }) =>
    app().inject({ method: 'PATCH', url: `/api/repos/${id}/config`, payload });
  const stored = () => readStoredConfig({ db: app().db, repoId });

  it('adds lowercased logins to the allowlist, sorted', async () => {
    await storeConfig({ db: app().db, repoId, updatedAt: LONG_AGO });

    const response = await patch({ payload: { allow: ['Alice', 'bob'] } });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      repoId,
      allowedSenders: ['alice', 'bob', OWNER],
      checks: [],
    });
    const row = await stored();

    expect(row.allowed_senders).toEqual(['alice', 'bob', OWNER]);
    expect(row.updated_at.getTime()).toBeGreaterThan(LONG_AGO.getTime());
  });

  it('does not duplicate a login that is already allowed, whatever its case', async () => {
    await patch({ payload: { allow: ['alice', 'BOB', 'bob'] } });
    const response = await patch({ payload: { allow: [OWNER.toUpperCase(), 'Alice'] } });

    expect(response.json<{ allowedSenders: string[] }>().allowedSenders).toEqual([
      'alice',
      'bob',
      OWNER,
    ]);
    expect((await stored()).allowed_senders).toEqual(['alice', 'bob', OWNER]);
  });

  it('removes lowercased logins with disallow, and ignores one that is not there', async () => {
    await storeConfig({ db: app().db, repoId, allowedSenders: [OWNER, 'bob', 'alice'] });

    const response = await patch({ payload: { disallow: ['Bob', 'stranger'] } });

    expect(response.statusCode).toBe(200);
    expect(response.json<{ allowedSenders: string[] }>().allowedSenders).toEqual(['alice', OWNER]);
    expect((await stored()).allowed_senders).toEqual(['alice', OWNER]);
  });

  it('applies allow and disallow from one request', async () => {
    const response = await patch({ payload: { allow: ['alice'], disallow: [OWNER] } });

    expect(response.json<{ allowedSenders: string[] }>().allowedSenders).toEqual(['alice']);
  });

  it('can empty the allowlist', async () => {
    const response = await patch({ payload: { disallow: [OWNER] } });

    expect(response.json<{ allowedSenders: string[] }>().allowedSenders).toEqual([]);
    expect((await stored()).allowed_senders).toEqual([]);
  });

  it('replaces the checks as given, and clears them with an empty list', async () => {
    await storeConfig({ db: app().db, repoId, checks: [UNIT_CHECK] });

    const replaced = await patch({ payload: { checks: [LINT_CHECK, UNIT_CHECK] } });

    expect(replaced.json()).toEqual({
      repoId,
      allowedSenders: [OWNER],
      checks: [LINT_CHECK, UNIT_CHECK],
    });
    expect((await stored()).checks).toEqual([LINT_CHECK, UNIT_CHECK]);

    await patch({ payload: { checks: [] } });

    expect((await stored()).checks).toEqual([]);
  });

  it('leaves the allowlist untouched when only checks are patched', async () => {
    await storeConfig({ db: app().db, repoId, allowedSenders: ['zed', 'alice'] });

    const response = await patch({ payload: { checks: [UNIT_CHECK] } });

    expect(response.json<{ allowedSenders: string[] }>().allowedSenders).toEqual(['zed', 'alice']);
  });

  it('leaves the checks untouched when only the allowlist is patched', async () => {
    await storeConfig({ db: app().db, repoId, checks: [UNIT_CHECK] });

    const response = await patch({ payload: { allow: ['alice'] } });

    expect(response.statusCode).toBe(200);
    expect((await stored()).checks).toEqual([UNIT_CHECK]);
  });

  it.each([
    ['an empty object', {}],
    ['only unknown fields', { allowedSenders: ['alice'] }],
    ['the same login in allow and disallow', { allow: ['Alice'], disallow: ['alice'] }],
    ['a login with a space', { allow: ['not a login'] }],
    ['a login longer than GitHub allows', { allow: ['a'.repeat(40)] }],
    ['allow that is not a list', { allow: 'alice' }],
    [`${MAX_LOGINS + 1} logins in allow`, { allow: logins(MAX_LOGINS + 1) }],
    [`${MAX_LOGINS + 1} logins in disallow`, { disallow: logins(MAX_LOGINS + 1) }],
    ['a NUL in a check command', { checks: [{ name: 'unit', command: 'pnpm\u0000test' }] }],
    ['a lone surrogate in a check command', { checks: [{ name: 'unit', command: 'a\ud800b' }] }],
    ['an empty check command', { checks: [{ name: 'unit', command: '' }] }],
    [
      'a check command that is too long',
      { checks: [{ name: 'unit', command: 'x'.repeat(MAX_COMMAND_LENGTH + 1) }] },
    ],
    ['an uppercase check name', { checks: [{ name: 'Unit', command: 'pnpm test' }] }],
    ['a check name with a leading dash', { checks: [{ name: '-unit', command: 'pnpm test' }] }],
    ['a check name of 41 characters', { checks: [{ name: 'a'.repeat(41), command: 'x' }] }],
    ['a check without a command', { checks: [{ name: 'unit' }] }],
    ['two checks with one name', { checks: [UNIT_CHECK, { ...LINT_CHECK, name: 'unit' }] }],
    [`${MAX_CHECKS + 1} checks`, { checks: checks(MAX_CHECKS + 1) }],
  ])('rejects %s with 400 and changes nothing', async (_name, payload) => {
    await storeConfig({ db: app().db, repoId, checks: [UNIT_CHECK], updatedAt: LONG_AGO });

    const response = await patch({ payload });

    expect(response.statusCode).toBe(400);
    expect(ApiErrorBodySchema.parse(response.json()).error.code).toBe('invalid_request');
    expect(await stored()).toEqual({
      allowed_senders: [OWNER],
      checks: [UNIT_CHECK],
      updated_at: LONG_AGO,
    });
  });

  it('accepts the maximum of logins, checks and command length', async () => {
    const response = await patch({
      payload: {
        allow: logins(MAX_LOGINS),
        checks: [
          ...checks(MAX_CHECKS - 1),
          { name: 'long', command: 'x'.repeat(MAX_COMMAND_LENGTH) },
        ],
      },
    });

    expect(response.statusCode).toBe(200);
  });

  it('answers 404 for a repo the factory does not know', async () => {
    const response = await patch({ id: UNKNOWN_REPO_ID, payload: { allow: ['alice'] } });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: 'not_found', message: `Repo ${UNKNOWN_REPO_ID} not found` },
    });
  });

  it.each(['abc', '0', '-1', '2147483648'])('rejects the repo id %s with 400', async (id) => {
    const response = await patch({ id, payload: { allow: ['alice'] } });

    expect(response.statusCode).toBe(400);
  });

  it('refuses a cross-site PATCH with 403 and changes nothing', async () => {
    const response = await app().inject({
      method: 'PATCH',
      url: `/api/repos/${repoId}/config`,
      headers: { 'sec-fetch-site': 'cross-site' },
      payload: { allow: ['alice'] },
    });

    expect(response.statusCode).toBe(403);
    expect((await stored()).allowed_senders).toEqual([OWNER]);
  });
});
