import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { loadTelegramConfig } from '../../src/config/telegram.ts';
import { GITHUB_ENV } from '../support/headless-env.ts';

const BOT_TOKEN = '123456789:test-token-0123456789-abcdefghijklmnop';
const ALLOWED_USER_ID = 424242;
const APP_ID = 12345;
const PRIVATE_KEY_PATH = '/keys/app.pem';
const APP_SLUG = 'Agent-Factory-Dev';

const TELEGRAM_ENV = {
  TELEGRAM_BOT_TOKEN: BOT_TOKEN,
  TELEGRAM_ALLOWED_USER_ID: String(ALLOWED_USER_ID),
};
// GITHUB_ENV is the GitHub intake; the rest is what the bot needs to act as the App.
const COMPLETE_ENV: NodeJS.ProcessEnv = {
  ...GITHUB_ENV,
  ...TELEGRAM_ENV,
  GITHUB_APP_ID: String(APP_ID),
  GITHUB_APP_PRIVATE_KEY_PATH: PRIVATE_KEY_PATH,
  GITHUB_APP_SLUG: APP_SLUG,
};

const issuesOf = ({ env }: { env: NodeJS.ProcessEnv }) => {
  try {
    loadTelegramConfig({ env });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return error.issues.map(({ path, message }) => ({ name: String(path[0]), message }));
    }

    throw error;
  }

  return [];
};

const issuedNames = ({ env }: { env: NodeJS.ProcessEnv }) =>
  issuesOf({ env }).map(({ name }) => name);

const without = ({ env, names }: { env: NodeJS.ProcessEnv; names: string[] }) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));

describe('loadTelegramConfig', () => {
  it('the config is null when neither token nor user id is set', () => {
    expect(loadTelegramConfig({ env: {} })).toBeNull();
    expect(loadTelegramConfig({ env: GITHUB_ENV })).toBeNull();
  });

  it('builds the settings from the variables, with no dashboard url or default repo', () => {
    expect(loadTelegramConfig({ env: COMPLETE_ENV })).toEqual({
      botToken: BOT_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      appId: APP_ID,
      privateKeyPath: PRIVATE_KEY_PATH,
      appBotLogin: 'agent-factory-dev[bot]',
      dashboardUrl: null,
      defaultRepo: null,
    });
  });

  it('token without user id is refused', () => {
    const env = without({ env: COMPLETE_ENV, names: ['TELEGRAM_ALLOWED_USER_ID'] });

    expect(issuedNames({ env })).toEqual(['TELEGRAM_ALLOWED_USER_ID']);
  });

  it('user id without token is refused', () => {
    const env = without({ env: COMPLETE_ENV, names: ['TELEGRAM_BOT_TOKEN'] });

    expect(issuedNames({ env })).toEqual(['TELEGRAM_BOT_TOKEN']);
  });

  it.each(['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY_PATH', 'GITHUB_APP_SLUG'])(
    'telegram needs %s, even with AGENT=simulated',
    (name) => {
      const env = { ...without({ env: COMPLETE_ENV, names: [name] }), AGENT: 'simulated' };

      expect(issuedNames({ env })).toEqual([name]);
    },
  );

  it('telegram needs GitHub intake, and each missing variable is its own issue', () => {
    const env = without({
      env: COMPLETE_ENV,
      names: ['GITHUB_WEBHOOK_SECRET', 'FACTORY_GITHUB_OWNER', 'FACTORY_API_TOKEN'],
    });

    expect(issuedNames({ env }).sort()).toEqual(['FACTORY_GITHUB_OWNER', 'GITHUB_WEBHOOK_SECRET']);
  });

  it('reports every missing requirement at once', () => {
    expect(issuedNames({ env: TELEGRAM_ENV }).sort()).toEqual([
      'FACTORY_GITHUB_OWNER',
      'GITHUB_APP_ID',
      'GITHUB_APP_PRIVATE_KEY_PATH',
      'GITHUB_APP_SLUG',
      'GITHUB_WEBHOOK_SECRET',
    ]);
  });

  it.each(['abc', '0', '-3', '12.5'])('refuses the app id %s', (appId) => {
    expect(issuedNames({ env: { ...COMPLETE_ENV, GITHUB_APP_ID: appId } })).toEqual([
      'GITHUB_APP_ID',
    ]);
  });

  it('refuses malformed values without echoing the token', () => {
    const badToken = 'not-a-token-secret-value';
    const issues = issuesOf({ env: { ...COMPLETE_ENV, TELEGRAM_BOT_TOKEN: badToken } });

    expect(issues.map(({ name }) => name)).toEqual(['TELEGRAM_BOT_TOKEN']);
    expect(JSON.stringify(issues)).not.toContain(badToken);
  });

  it.each(['0', '-1', '12.5', 'abc', '1e3', '99999999999999999999'])(
    'refuses the user id %s',
    (userId) => {
      const env = { ...COMPLETE_ENV, TELEGRAM_ALLOWED_USER_ID: userId };

      expect(issuedNames({ env })).toEqual(['TELEGRAM_ALLOWED_USER_ID']);
    },
  );

  it.each([
    ['GITHUB_APP_SLUG', 'bad slug'],
    ['GITHUB_APP_SLUG', 'a'.repeat(40)],
    ['FACTORY_DASHBOARD_URL', 'ftp://dashboard.example.com'],
    ['FACTORY_DASHBOARD_URL', 'not a url'],
    ['TELEGRAM_DEFAULT_REPO', 'no-slash'],
    ['TELEGRAM_DEFAULT_REPO', 'owner/name/extra'],
    ['TELEGRAM_DEFAULT_REPO', 'bad_owner/name'],
    ['TELEGRAM_DEFAULT_REPO', 'owner/bad name'],
    ['TELEGRAM_DEFAULT_REPO', '/name'],
  ])('refuses %s=%s', (name, value) => {
    expect(issuedNames({ env: { ...COMPLETE_ENV, [name]: value } })).toEqual([name]);
  });

  it('dashboard url drops its trailing slash', () => {
    const env = { ...COMPLETE_ENV, FACTORY_DASHBOARD_URL: 'http://localhost:5173/' };

    expect(loadTelegramConfig({ env })?.dashboardUrl).toBe('http://localhost:5173');
  });

  it('default repo splits into owner and name', () => {
    const env = { ...COMPLETE_ENV, TELEGRAM_DEFAULT_REPO: 'factory-owner/agent.factory_1' };

    expect(loadTelegramConfig({ env })?.defaultRepo).toEqual({
      owner: 'factory-owner',
      name: 'agent.factory_1',
    });
  });

  it('blank telegram lines count as unset', () => {
    const env = {
      ...GITHUB_ENV,
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_ALLOWED_USER_ID: '',
      GITHUB_APP_SLUG: '',
      FACTORY_DASHBOARD_URL: '',
      TELEGRAM_DEFAULT_REPO: '',
    };

    expect(loadTelegramConfig({ env })).toBeNull();
  });

  it('blank optional lines leave the dashboard url and default repo null', () => {
    const env = { ...COMPLETE_ENV, FACTORY_DASHBOARD_URL: '', TELEGRAM_DEFAULT_REPO: '' };
    const config = loadTelegramConfig({ env });

    expect(config?.dashboardUrl).toBeNull();
    expect(config?.defaultRepo).toBeNull();
  });

  it('a blank user id counts as missing when the token is set', () => {
    const env = { ...COMPLETE_ENV, TELEGRAM_ALLOWED_USER_ID: '' };

    expect(issuedNames({ env })).toEqual(['TELEGRAM_ALLOWED_USER_ID']);
  });
});
