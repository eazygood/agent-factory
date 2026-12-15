import { TEST_API_TOKEN } from './api-token.ts';

export const ANTHROPIC_KEY = 'sk-ant-test-key-do-not-echo-0123456789';
export const OPENROUTER_KEY = 'sk-or-test-key-do-not-echo-9876543210';

export const GITHUB_ENV = {
  GITHUB_WEBHOOK_SECRET: 'test-secret-0123456789',
  FACTORY_GITHUB_OWNER: 'Factory-Owner',
  FACTORY_API_TOKEN: TEST_API_TOKEN,
};

export const HEADLESS_ENV = {
  ...GITHUB_ENV,
  AGENT: 'claude-headless',
  GITHUB_APP_ID: '12345',
  GITHUB_APP_PRIVATE_KEY_PATH: '/keys/app.pem',
  FACTORY_ANTHROPIC_API_KEY: ANTHROPIC_KEY,
  FACTORY_WORKSPACES_DIR: '/var/factory/workspaces',
};
