import { createGithubIssuesApp } from '../../src/adapters/github/github-issues-app.ts';
import type { GithubFetch } from '../../src/adapters/github/github-request.ts';
import { createFakeGithub } from './fake-github.ts';
import type { FakeReply } from './fake-github.ts';
import { TEST_PRIVATE_KEY_PEM } from './github-app-keys.ts';

export const APP_ID = '98765';
export const INSTALLATION_TOKEN = 'ghs_issuesToken123';
export const BODY_SECRET = 'response-body-secret-detail';
export const REPO = 'acme/widgets';
export const ISSUE_NUMBER = 42;
export const HTTP_CREATED = 201;
export const HTTP_OK = 200;
export const HTTP_UNPROCESSABLE = 422;
export const HTTP_SERVICE_UNAVAILABLE = 503;

export const setupGithubIssuesApp = ({
  replies,
}: {
  replies: Record<string, FakeReply | FakeReply[]>;
}) => {
  const fake = createFakeGithub({ replies });
  const app = createGithubIssuesApp({
    appId: APP_ID,
    privateKeyPem: TEST_PRIVATE_KEY_PEM,
    fetch: fake.fetch,
  });

  return { app, ...fake };
};

export const setupGithubIssuesAppWithFetch = ({ fetch }: { fetch: GithubFetch }) =>
  createGithubIssuesApp({ appId: APP_ID, privateKeyPem: TEST_PRIVATE_KEY_PEM, fetch });

export const bearerToken = ({ authorization }: { authorization: string | undefined }): string =>
  (authorization ?? '').replace('Bearer ', '');
