import { homedir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';
import { ANTHROPIC_KEY, GITHUB_ENV, HEADLESS_ENV } from '../support/headless-env.ts';

const errorMessage = ({ env }: { env: NodeJS.ProcessEnv }) => {
  try {
    loadConfig({ env });
  } catch (error) {
    return String(error);
  }

  return '';
};

describe('loadConfig, headless agent', () => {
  it('builds the headless settings from the variables', () => {
    const config = loadConfig({ env: HEADLESS_ENV });

    expect(config.agent).toBe('claude-headless');
    expect(config.headless).toEqual({
      appId: 12345,
      privateKeyPath: '/keys/app.pem',
      credential: { kind: 'api_key', value: ANTHROPIC_KEY },
      proxyBindHost: '127.0.0.1',
      proxyConnectHost: 'host.docker.internal',
      agentModel: null,
      workspacesDir: '/var/factory/workspaces',
    });
  });

  it('is null for the simulated agent', () => {
    expect(loadConfig({ env: {} }).headless).toBeNull();
  });

  it('ignores the headless variables for the simulated agent, even malformed ones', () => {
    const config = loadConfig({
      env: {
        AGENT: 'simulated',
        GITHUB_APP_ID: 'not-a-number',
        FACTORY_WORKSPACES_DIR: 'relative/dir',
      },
    });

    expect(config.headless).toBeNull();
  });

  it.each(['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY_PATH', 'FACTORY_ANTHROPIC_API_KEY'])(
    'requires %s and names it',
    (name) => {
      const env = { ...HEADLESS_ENV, [name]: undefined };

      expect(() => loadConfig({ env })).toThrow(new RegExp(name));
    },
  );

  it.each(['0', '-3', '1.5', 'abc'])('rejects GITHUB_APP_ID=%s', (value) => {
    expect(() => loadConfig({ env: { ...HEADLESS_ENV, GITHUB_APP_ID: value } })).toThrow(
      /GITHUB_APP_ID/,
    );
  });

  it('lists every missing variable at once', () => {
    const message = errorMessage({
      env: { ...GITHUB_ENV, AGENT: 'claude-headless' },
    });

    expect(message).toContain('GITHUB_APP_ID');
    expect(message).toContain('GITHUB_APP_PRIVATE_KEY_PATH');
    expect(message).toContain('FACTORY_ANTHROPIC_API_KEY');
  });

  it('never echoes the Anthropic key when validation fails', () => {
    const message = errorMessage({
      env: { ...HEADLESS_ENV, GITHUB_APP_ID: undefined, FACTORY_WORKSPACES_DIR: 'relative' },
    });

    expect(message).toContain('GITHUB_APP_ID');
    expect(message).not.toContain(ANTHROPIC_KEY);
  });

  describe('GitHub configuration', () => {
    const NO_GITHUB = {
      ...HEADLESS_ENV,
      GITHUB_WEBHOOK_SECRET: undefined,
      FACTORY_GITHUB_OWNER: undefined,
      FACTORY_API_TOKEN: undefined,
    };

    it('requires the owner and the webhook secret, and names them', () => {
      const message = errorMessage({ env: NO_GITHUB });

      expect(message).toContain('FACTORY_GITHUB_OWNER');
      expect(message).toContain('GITHUB_WEBHOOK_SECRET');
    });

    it('names each of them once when only one is set', () => {
      const secretOnly = errorMessage({
        env: { ...NO_GITHUB, GITHUB_WEBHOOK_SECRET: GITHUB_ENV.GITHUB_WEBHOOK_SECRET },
      });

      expect(secretOnly.match(/FACTORY_GITHUB_OWNER is required/g)).toHaveLength(1);
    });

    it('requires FACTORY_API_TOKEN once the other two are set', () => {
      const env = { ...HEADLESS_ENV, FACTORY_API_TOKEN: undefined };

      expect(() => loadConfig({ env })).toThrow(/FACTORY_API_TOKEN/);
    });

    it('does not ask the simulated agent for any of it', () => {
      expect(() => loadConfig({ env: { AGENT: 'simulated' } })).not.toThrow();
    });
  });

  describe('empty variables', () => {
    it('treats an empty headless variable as unset', () => {
      const env = { ...HEADLESS_ENV, FACTORY_WORKSPACES_DIR: '' };

      expect(loadConfig({ env }).headless?.workspacesDir).toBe(
        path.join(homedir(), '.agent-factory', 'workspaces'),
      );
    });

    it('treats an empty required variable as missing, and names it', () => {
      expect(() => loadConfig({ env: { ...HEADLESS_ENV, GITHUB_APP_ID: '' } })).toThrow(
        /GITHUB_APP_ID/,
      );
      expect(() => loadConfig({ env: { ...HEADLESS_ENV, FACTORY_ANTHROPIC_API_KEY: '' } })).toThrow(
        /FACTORY_ANTHROPIC_API_KEY/,
      );
    });

    it('lets a simulated worker start with `KEY=` lines copied from .env.example', () => {
      const env = {
        GITHUB_APP_ID: '',
        GITHUB_APP_PRIVATE_KEY_PATH: '',
        FACTORY_ANTHROPIC_API_KEY: '',
        FACTORY_WORKSPACES_DIR: '',
      };

      expect(loadConfig({ env }).headless).toBeNull();
    });

    it('still rejects an empty pre-existing variable', () => {
      expect(() => loadConfig({ env: { FACTORY_API_TOKEN: '' } })).toThrow(/FACTORY_API_TOKEN/);
      expect(() => loadConfig({ env: { FACTORY_GITHUB_OWNER: '' } })).toThrow();
    });
  });
});
