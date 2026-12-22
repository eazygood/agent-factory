import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';
import { TEST_API_TOKEN } from '../support/api-token.ts';

describe('loadConfig', () => {
  it('defaults every setting for local development', () => {
    expect(loadConfig({ env: {} })).toEqual({
      databaseUrl: 'postgres://agent_factory:agent_factory@127.0.0.1:5432/agent_factory',
      logLevel: 'info',
      apiHost: '127.0.0.1',
      apiPort: 3000,
      agent: 'simulated',
      workerId: null,
      workerPollIntervalMs: 1000,
      simulatedStepDelayMs: 1500,
      github: null,
      apiToken: null,
      smeeUrl: null,
      headless: null,
      tracing: null,
      traceLinks: null,
    });
  });

  it('accepts a postgresql:// url', () => {
    const config = loadConfig({ env: { DATABASE_URL: 'postgresql://u:p@h:5432/d' } });

    expect(config.databaseUrl).toBe('postgresql://u:p@h:5432/d');
  });

  it('rejects a non-postgres url', () => {
    expect(() => loadConfig({ env: { DATABASE_URL: 'mysql://u:p@h/d' } })).toThrow();
  });

  it('rejects an unknown agent', () => {
    expect(() => loadConfig({ env: { AGENT: 'claude' } })).toThrow();
  });

  it('takes WORKER_ID and rejects one with spaces', () => {
    expect(loadConfig({ env: { WORKER_ID: 'worker-test-a' } }).workerId).toBe('worker-test-a');
    expect(() => loadConfig({ env: { WORKER_ID: 'bad id' } })).toThrow();
  });

  it('rejects a zero poll interval', () => {
    expect(() => loadConfig({ env: { WORKER_POLL_INTERVAL_MS: '0' } })).toThrow();
  });

  describe('github intake', () => {
    const SECRET = 'test-secret-0123456789';
    const GITHUB_ENV = {
      GITHUB_WEBHOOK_SECRET: SECRET,
      FACTORY_GITHUB_OWNER: 'Factory-Owner',
      FACTORY_API_TOKEN: TEST_API_TOKEN,
    };

    it('has no github settings when neither variable is set', () => {
      expect(loadConfig({ env: {} }).github).toBeNull();
    });

    it('takes the secret and lowercases the owner', () => {
      const config = loadConfig({ env: GITHUB_ENV });

      expect(config.github).toEqual({
        webhookSecret: SECRET,
        owner: 'factory-owner',
        appBotLogin: null,
      });
    });

    it('rejects a secret without an owner and names the missing variable', () => {
      expect(() => loadConfig({ env: { GITHUB_WEBHOOK_SECRET: SECRET } })).toThrow(
        /FACTORY_GITHUB_OWNER/,
      );
    });

    it('rejects an owner without a secret and names the missing variable', () => {
      expect(() => loadConfig({ env: { FACTORY_GITHUB_OWNER: 'factory-owner' } })).toThrow(
        /GITHUB_WEBHOOK_SECRET/,
      );
    });

    it('rejects a 15-character secret', () => {
      expect(() =>
        loadConfig({
          env: { ...GITHUB_ENV, GITHUB_WEBHOOK_SECRET: 'x'.repeat(15) },
        }),
      ).toThrow();
    });

    it('rejects an owner that is not a github login', () => {
      expect(() =>
        loadConfig({
          env: { ...GITHUB_ENV, FACTORY_GITHUB_OWNER: 'not a login' },
        }),
      ).toThrow();
    });

    it('takes an https smee url and rejects an http one', () => {
      expect(loadConfig({ env: { SMEE_URL: 'https://smee.io/abc123' } }).smeeUrl).toBe(
        'https://smee.io/abc123',
      );
      expect(() => loadConfig({ env: { SMEE_URL: 'http://smee.io/abc123' } })).toThrow();
    });

    it('does not echo the secret when validation fails', () => {
      const secret = 'short-secret';
      const env = { ...GITHUB_ENV, GITHUB_WEBHOOK_SECRET: secret };
      let message = '';

      try {
        loadConfig({ env });
      } catch (error) {
        message = String(error);
      }

      expect(message).not.toBe('');
      expect(message).not.toContain(secret);
    });
  });

  describe('api token', () => {
    const GITHUB_WITHOUT_TOKEN = {
      GITHUB_WEBHOOK_SECRET: 'test-secret-0123456789',
      FACTORY_GITHUB_OWNER: 'factory-owner',
    };

    it('is null when neither GitHub nor a token is configured', () => {
      expect(loadConfig({ env: {} }).apiToken).toBeNull();
    });

    it('is taken from FACTORY_API_TOKEN', () => {
      expect(loadConfig({ env: { FACTORY_API_TOKEN: TEST_API_TOKEN } }).apiToken).toBe(
        TEST_API_TOKEN,
      );
    });

    it('is required when GitHub is configured, and the error names it', () => {
      expect(() => loadConfig({ env: GITHUB_WITHOUT_TOKEN })).toThrow(/FACTORY_API_TOKEN/);
    });

    it('rejects a token shorter than 32 characters', () => {
      expect(() => loadConfig({ env: { FACTORY_API_TOKEN: 'x'.repeat(31) } })).toThrow(
        /FACTORY_API_TOKEN/,
      );
      expect(() =>
        loadConfig({ env: { ...GITHUB_WITHOUT_TOKEN, FACTORY_API_TOKEN: 'x'.repeat(31) } }),
      ).toThrow(/FACTORY_API_TOKEN/);
    });

    it('accepts a token of exactly 32 characters', () => {
      expect(loadConfig({ env: { FACTORY_API_TOKEN: 'x'.repeat(32) } }).apiToken).toBe(
        'x'.repeat(32),
      );
    });

    it('does not echo the token when validation fails', () => {
      const token = 'short-token-value';
      let message = '';

      try {
        loadConfig({ env: { FACTORY_API_TOKEN: token } });
      } catch (error) {
        message = String(error);
      }

      expect(message).not.toBe('');
      expect(message).not.toContain(token);
    });
  });
});
