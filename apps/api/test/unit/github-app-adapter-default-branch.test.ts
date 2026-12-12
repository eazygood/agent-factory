import { describe, expect, it } from 'vitest';

import { GithubRequestError } from '../../src/errors/github-request-error.ts';
import {
  COMMON_HEADERS,
  INSTALLATION_TOKEN,
  setupGithubApp as setup,
} from '../support/github-app-setup.ts';

const ROUTE = 'GET /repos/acme/widgets';
const HTTP_NOT_FOUND = 404;
const BODY_SECRET = 'response-body-secret-detail';

const failure = async ({ run }: { run: () => Promise<unknown> }): Promise<GithubRequestError> => {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(GithubRequestError);

    return error as GithubRequestError;
  }

  throw new Error('Expected the call to throw');
};

describe('createGithubApp.fetchDefaultBranch', () => {
  it('reads default_branch from GET /repos/{owner}/{name} with the installation token', async () => {
    const { app, calls } = setup({
      replies: { [ROUTE]: { body: { id: 7, full_name: 'acme/widgets', default_branch: 'trunk' } } },
    });

    const branch = await app.fetchDefaultBranch({
      token: INSTALLATION_TOKEN,
      repo: 'acme/widgets',
    });

    expect(branch).toBe('trunk');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('GET');
    expect(calls[0]?.url).toBe('https://api.github.com/repos/acme/widgets');
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.headers).toMatchObject({
      ...COMMON_HEADERS,
      Authorization: `Bearer ${INSTALLATION_TOKEN}`,
    });
    expect(calls[0]?.headers['Content-Type']).toBeUndefined();
  });

  it.each([
    ['no default_branch', { body: { id: 7 } }],
    ['an empty default_branch', { body: { default_branch: '' } }],
    ['a non-string default_branch', { body: { default_branch: 5 } }],
    ['a null default_branch', { body: { default_branch: null } }],
    ['a body that is not JSON', { text: `not json ${BODY_SECRET}` }],
  ])('rejects %s as an unexpected response, without quoting it', async (_name, reply) => {
    const { app } = setup({ replies: { [ROUTE]: reply } });

    const error = await failure({
      run: () => app.fetchDefaultBranch({ token: INSTALLATION_TOKEN, repo: 'acme/widgets' }),
    });

    expect(error.message).toBe(
      'GitHub request failed: 200 GET /repos/acme/widgets (unexpected response)',
    );
    expect(error.message).not.toContain(BODY_SECRET);
  });

  it('turns a 404 into a GithubRequestError that names the status and the path only', async () => {
    const { app } = setup({
      replies: { [ROUTE]: { status: HTTP_NOT_FOUND, body: { message: BODY_SECRET } } },
    });

    const error = await failure({
      run: () => app.fetchDefaultBranch({ token: INSTALLATION_TOKEN, repo: 'acme/widgets' }),
    });

    expect(error.status).toBe(HTTP_NOT_FOUND);
    expect(error.path).toBe('/repos/acme/widgets');
    expect(error.message).toBe('GitHub request failed: 404 GET /repos/acme/widgets');
    expect(error.message).not.toContain(INSTALLATION_TOKEN);
    expect(error.message).not.toContain(BODY_SECRET);
  });

  it.each(['acme', 'acme/widgets/extra', '../acme/widgets', 'acme/wid gets', 'acme/'])(
    'refuses the repository "%s" before any request is made',
    async (repo) => {
      const { app, calls } = setup({ replies: {} });

      await expect(app.fetchDefaultBranch({ token: INSTALLATION_TOKEN, repo })).rejects.toThrow(
        'The repository must be "owner/name"',
      );
      expect(calls).toHaveLength(0);
    },
  );
});
