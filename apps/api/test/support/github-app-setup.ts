import { createGithubApp } from '../../src/adapters/github/github-app-adapter.ts';
import { createFakeGithub } from './fake-github.ts';
import type { FakeReply } from './fake-github.ts';
import { TEST_PRIVATE_KEY_PEM } from './github-app-keys.ts';

export const APP_ID = '98765';
export const INSTALLATION_TOKEN = 'ghs_installationToken123';
export const HTTP_CREATED = 201;

const NOW_SECONDS = 1_700_000_000;

export const COMMON_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'agent-factory',
};

export const setupGithubApp = ({
  replies,
}: {
  replies: Record<string, FakeReply | FakeReply[]>;
}) => {
  const fake = createFakeGithub({ replies });
  const app = createGithubApp({
    appId: APP_ID,
    privateKeyPem: TEST_PRIVATE_KEY_PEM,
    fetch: fake.fetch,
    nowSeconds: () => NOW_SECONDS,
  });

  return { app, ...fake };
};
