import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';
import { GITHUB_ENV } from '../support/headless-env.ts';

const APP_SLUG = 'Agent-Factory-Dev';

// The API and the workers read one variable of the bot's: the App slug, for the trigger.
describe('loadConfig and the bot variables', () => {
  it('has no bot settings, and a half-set bot configuration does not stop the process', () => {
    const env = {
      ...GITHUB_ENV,
      TELEGRAM_BOT_TOKEN: 'not-a-token',
      FACTORY_DASHBOARD_URL: 'ftp://dashboard.example.com',
      TELEGRAM_DEFAULT_REPO: 'no-slash',
    };

    expect(Object.keys(loadConfig({ env }))).not.toContain('telegram');
  });

  it('appBotLogin is the lowercased slug plus [bot]', () => {
    const env = { ...GITHUB_ENV, GITHUB_APP_SLUG: APP_SLUG };

    expect(loadConfig({ env }).github?.appBotLogin).toBe('agent-factory-dev[bot]');
  });

  it('appBotLogin is null when the slug is unset or blank, and the owner and secret are unchanged', () => {
    for (const env of [GITHUB_ENV, { ...GITHUB_ENV, GITHUB_APP_SLUG: '' }]) {
      expect(loadConfig({ env }).github).toEqual({
        webhookSecret: GITHUB_ENV.GITHUB_WEBHOOK_SECRET,
        owner: 'factory-owner',
        appBotLogin: null,
      });
    }
  });

  it.each(['bad slug', 'a'.repeat(40)])('a malformed slug (%s) is still refused', (slug) => {
    expect(() => loadConfig({ env: { ...GITHUB_ENV, GITHUB_APP_SLUG: slug } })).toThrow(
      'GITHUB_APP_SLUG',
    );
  });
});
