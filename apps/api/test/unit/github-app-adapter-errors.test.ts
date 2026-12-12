import { describe, expect, it } from 'vitest';

import { createGithubApp } from '../../src/adapters/github/github-app-adapter.ts';
import { AppError } from '../../src/errors/app-error.ts';
import { GithubRequestError } from '../../src/errors/github-request-error.ts';
import { createFakeGithub } from '../support/fake-github.ts';
import type { FakeReply } from '../support/fake-github.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';

const INSTALLATION_ID = 7;
const MINT_ROUTE = `POST /app/installations/${INSTALLATION_ID}/access_tokens`;
const PULLS_ROUTE = 'POST /repos/acme/widgets/pulls';
const INSTALLATION_TOKEN = 'ghs_installationToken123';
const BODY_SECRET = 'response-body-secret-detail';
const HTTP_UNPROCESSABLE = 422;
const HTTP_UNAUTHORIZED = 401;
const HTTP_BAD_GATEWAY = 502;

const setup = ({ replies }: { replies: Record<string, FakeReply> }) => {
  const fake = createFakeGithub({ replies });
  const app = createGithubApp({
    appId: '98765',
    privateKeyPem: TEST_PRIVATE_KEY_PEM,
    fetch: fake.fetch,
    nowSeconds: () => 1_700_000_000,
  });

  return { app, ...fake };
};

const failure = async ({ run }: { run: () => Promise<unknown> }): Promise<GithubRequestError> => {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(GithubRequestError);

    return error as GithubRequestError;
  }

  throw new Error('Expected the call to throw');
};

const pullRequestInput = {
  token: INSTALLATION_TOKEN,
  repo: 'acme/widgets',
  head: 'factory/AF-9',
  base: 'main',
  title: 'AF-9: a change',
  body: 'Closes #4',
};

describe('GithubRequestError', () => {
  it('is an internal 502 AppError that keeps the status and the path only', () => {
    const error = new GithubRequestError({
      status: HTTP_UNPROCESSABLE,
      method: 'POST',
      path: '/repos/acme/widgets/pulls?per_page=5',
    });

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe('internal');
    expect(error.statusCode).toBe(HTTP_BAD_GATEWAY);
    expect(error.status).toBe(HTTP_UNPROCESSABLE);
    expect(error.path).toBe('/repos/acme/widgets/pulls');
    expect(error.message).toBe('GitHub request failed: 422 POST /repos/acme/widgets/pulls');
  });
});

describe('createGithubApp failures', () => {
  it('throws a GithubRequestError on a 422 without the response body in the message', async () => {
    const { app } = setup({
      replies: {
        [PULLS_ROUTE]: {
          status: HTTP_UNPROCESSABLE,
          body: { message: 'Validation Failed', errors: [{ message: BODY_SECRET }] },
        },
      },
    });

    const error = await failure({ run: () => app.openPullRequest(pullRequestInput) });

    expect(error.status).toBe(HTTP_UNPROCESSABLE);
    expect(error.path).toBe('/repos/acme/widgets/pulls');
    expect(error.message).toBe('GitHub request failed: 422 POST /repos/acme/widgets/pulls');
    expect(JSON.stringify(error)).not.toContain(BODY_SECRET);
    expect(error.message).not.toContain('Validation Failed');
    expect(error.message).not.toContain(INSTALLATION_TOKEN);
  });

  it('keeps the app JWT and the private key out of a failed token request', async () => {
    const { app, calls } = setup({
      replies: { [MINT_ROUTE]: { status: HTTP_UNAUTHORIZED, body: { message: BODY_SECRET } } },
    });

    const error = await failure({
      run: () =>
        app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: 'acme/widgets' }),
    });
    const jwt = (calls[0]?.headers.Authorization ?? '').slice('Bearer '.length);

    expect(jwt.length).toBeGreaterThan(0);
    expect(error.message).toBe(
      `GitHub request failed: 401 POST /app/installations/${INSTALLATION_ID}/access_tokens`,
    );
    expect(error.message).not.toContain(jwt);
    expect(error.message).not.toContain('PRIVATE KEY');
    expect(error.cause).toBeUndefined();
  });

  it('does not quote a 2xx body that is not JSON, since it may hold the token', async () => {
    const { app } = setup({
      replies: { [MINT_ROUTE]: { status: 201, text: `not json ${INSTALLATION_TOKEN}` } },
    });

    const error = await failure({
      run: () =>
        app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: 'acme/widgets' }),
    });

    expect(error.status).toBe(201);
    expect(error.message).not.toContain(INSTALLATION_TOKEN);
    expect(error.cause).toBeUndefined();
  });

  it('rejects a 2xx body of the wrong shape without quoting it', async () => {
    const { app } = setup({
      replies: { [MINT_ROUTE]: { status: 201, body: { token: 12345, extra: BODY_SECRET } } },
    });

    const error = await failure({
      run: () =>
        app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: 'acme/widgets' }),
    });

    expect(error.message).not.toContain(BODY_SECRET);
    expect(error.message).not.toContain('12345');
  });

  it('refuses a repository that is not owner/name before any request is made', async () => {
    const { app, calls } = setup({ replies: {} });

    await expect(
      app.mintInstallationToken({ installationId: INSTALLATION_ID, repo: 'acme/widgets/extra' }),
    ).rejects.toThrow('The repository must be "owner/name"');
    await expect(
      app.openPullRequest({ ...pullRequestInput, repo: '../acme/widgets' }),
    ).rejects.toThrow('The repository must be "owner/name"');

    expect(calls).toHaveLength(0);
  });
});
