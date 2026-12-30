import { afterEach, describe, expect, it, vi } from 'vitest';

import { GITHUB_REQUEST_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import { decodeJwt } from '../support/github-app-keys.ts';
import {
  APP_ID,
  COMMON_HEADERS,
  HTTP_CREATED,
  INSTALLATION_TOKEN,
  setupGithubApp as setup,
} from '../support/github-app-setup.ts';

const INSTALLATION_ID = 424242;

const bearer = ({ authorization }: { authorization: string | undefined }) => {
  expect(authorization).toMatch(/^Bearer \S+$/);

  return (authorization ?? '').slice('Bearer '.length);
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createGithubApp.mintInstallationToken', () => {
  const replies = {
    [`POST /app/installations/${INSTALLATION_ID}/access_tokens`]: {
      status: HTTP_CREATED,
      body: { token: INSTALLATION_TOKEN },
    },
  };

  it('posts a one-repository request scoped to contents, pull requests and issues, signed with the app JWT', async () => {
    const { app, calls } = setup({ replies });

    const token = await app.mintInstallationToken({
      installationId: INSTALLATION_ID,
      repo: 'acme/widgets',
    });

    expect(token).toBe(INSTALLATION_TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.url).toBe(
      `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`,
    );
    expect(calls[0]?.body).toEqual({
      repositories: ['widgets'],
      permissions: {
        contents: 'write',
        pull_requests: 'write',
        issues: 'read',
        checks: 'read',
        actions: 'read',
      },
    });
    expect(calls[0]?.headers).toMatchObject(COMMON_HEADERS);

    const { signatureValid, payload } = decodeJwt({
      jwt: bearer({ authorization: calls[0]?.headers.Authorization }),
    });

    expect(signatureValid).toBe(true);
    expect(payload.iss).toBe(APP_ID);
  });

  it('gives every request a timeout signal of GITHUB_REQUEST_TIMEOUT_MS', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const { app, calls } = setup({ replies });

    await app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: 'acme/widgets' });

    expect(timeout).toHaveBeenCalledWith(GITHUB_REQUEST_TIMEOUT_MS);
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]?.signal?.aborted).toBe(false);
  });
});

describe('createGithubApp.botIdentity', () => {
  const replies = {
    'GET /app': { body: { slug: 'agent-factory' } },
    'GET /users/agent-factory[bot]': { body: { id: 555 } },
  };

  // GitHub answers an App JWT on /users/... with 401: a JWT is only valid on /app endpoints.
  it('reads the slug from /app with the app JWT and the id from /users/<slug>[bot] with no credential', async () => {
    const { app, calls } = setup({ replies });

    expect(await app.botIdentity()).toEqual({
      name: 'agent-factory[bot]',
      email: '555+agent-factory[bot]@users.noreply.github.com',
    });
    expect(calls.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /app',
      'GET /users/agent-factory[bot]',
    ]);

    const [appCall, userCall] = calls;

    for (const call of calls) {
      expect(call.headers).toMatchObject(COMMON_HEADERS);
      expect(call.body).toBeUndefined();
    }

    expect(
      decodeJwt({ jwt: bearer({ authorization: appCall?.headers.Authorization }) }),
    ).toMatchObject({ signatureValid: true });
    expect(userCall?.headers).not.toHaveProperty('Authorization');
  });

  it('is fetched once, including by two callers at the same time', async () => {
    const { app, calls } = setup({ replies });

    const [first, second] = await Promise.all([app.botIdentity(), app.botIdentity()]);
    const third = await app.botIdentity();

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(calls).toHaveLength(2);
  });

  it('does not cache a failure', async () => {
    const { app } = setup({
      replies: { ...replies, 'GET /app': [{ status: 500 }, { body: { slug: 'agent-factory' } }] },
    });

    await expect(app.botIdentity()).rejects.toThrow('GitHub request failed: 500 GET /app');
    await expect(app.botIdentity()).resolves.toMatchObject({ name: 'agent-factory[bot]' });
  });
});
