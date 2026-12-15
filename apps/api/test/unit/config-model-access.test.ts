import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.ts';
import { ANTHROPIC_KEY, HEADLESS_ENV, OPENROUTER_KEY } from '../support/headless-env.ts';

const ANTHROPIC_VAR = 'FACTORY_ANTHROPIC_API_KEY';
const OPENROUTER_VAR = 'FACTORY_OPENROUTER_API_KEY';
const BIND_VAR = 'FACTORY_MODEL_PROXY_BIND_HOST';
const MODEL_VAR = 'FACTORY_AGENT_MODEL';
const MAX_MODEL_LENGTH = 64;
const OPENROUTER_ONLY = {
  ...HEADLESS_ENV,
  FACTORY_ANTHROPIC_API_KEY: undefined,
  FACTORY_OPENROUTER_API_KEY: OPENROUTER_KEY,
};
const NO_KEY = { ...HEADLESS_ENV, FACTORY_ANTHROPIC_API_KEY: undefined };

const errorMessage = ({ env }: { env: NodeJS.ProcessEnv }) => {
  try {
    loadConfig({ env });
  } catch (error) {
    return String(error);
  }

  return '';
};

describe('loadConfig, the model credential', () => {
  it('claude-headless with both credential variables set is refused, naming the variables set, quoting no value', () => {
    const message = errorMessage({
      env: { ...HEADLESS_ENV, FACTORY_OPENROUTER_API_KEY: OPENROUTER_KEY },
    });

    expect(message).toContain(ANTHROPIC_VAR);
    expect(message).toContain(OPENROUTER_VAR);
    expect(message).not.toContain(ANTHROPIC_KEY);
    expect(message).not.toContain(OPENROUTER_KEY);
  });

  it('claude-headless with none is refused', () => {
    const message = errorMessage({ env: NO_KEY });

    expect(message).toContain(ANTHROPIC_VAR);
    expect(message).toContain(OPENROUTER_VAR);
  });

  it('blank KEY= counts as unset', () => {
    const blankAnthropic = { ...OPENROUTER_ONLY, FACTORY_ANTHROPIC_API_KEY: '' };
    const blankOpenRouter = { ...HEADLESS_ENV, FACTORY_OPENROUTER_API_KEY: '' };
    const bothBlank = {
      ...HEADLESS_ENV,
      FACTORY_ANTHROPIC_API_KEY: '',
      FACTORY_OPENROUTER_API_KEY: '',
    };

    expect(loadConfig({ env: blankAnthropic }).headless?.credential.kind).toBe('openrouter');
    expect(loadConfig({ env: blankOpenRouter }).headless?.credential.kind).toBe('api_key');
    expect(errorMessage({ env: bothBlank })).toContain(ANTHROPIC_VAR);
  });

  it('Anthropic key alone yields api_key', () => {
    expect(loadConfig({ env: HEADLESS_ENV }).headless?.credential).toEqual({
      kind: 'api_key',
      value: ANTHROPIC_KEY,
    });
  });

  it('OpenRouter key alone yields openrouter', () => {
    expect(loadConfig({ env: OPENROUTER_ONLY }).headless?.credential).toEqual({
      kind: 'openrouter',
      value: OPENROUTER_KEY,
    });
  });

  it('a bare OPENROUTER_API_KEY in the environment is ignored', () => {
    const stray = { OPENROUTER_API_KEY: OPENROUTER_KEY };

    expect(loadConfig({ env: { ...HEADLESS_ENV, ...stray } }).headless?.credential).toEqual({
      kind: 'api_key',
      value: ANTHROPIC_KEY,
    });
    expect(errorMessage({ env: { ...NO_KEY, ...stray } })).toContain(ANTHROPIC_VAR);
  });

  it('never echoes either key when another variable fails', () => {
    const message = errorMessage({
      env: {
        ...HEADLESS_ENV,
        FACTORY_OPENROUTER_API_KEY: OPENROUTER_KEY,
        GITHUB_APP_ID: undefined,
      },
    });

    expect(message).toContain('GITHUB_APP_ID');
    expect(message).not.toContain(ANTHROPIC_KEY);
    expect(message).not.toContain(OPENROUTER_KEY);
  });

  it('a simulated worker ignores both keys and every model variable, even wrong ones', () => {
    const env = {
      AGENT: 'simulated',
      FACTORY_ANTHROPIC_API_KEY: ANTHROPIC_KEY,
      FACTORY_OPENROUTER_API_KEY: OPENROUTER_KEY,
      FACTORY_MODEL_PROXY_BIND_HOST: '0.0.0.0',
      FACTORY_AGENT_MODEL: 'not a model',
    };

    expect(loadConfig({ env }).headless).toBeNull();
  });
});

describe('loadConfig, the model proxy hosts', () => {
  it('defaults to loopback for the bind host and host.docker.internal for the connect host', () => {
    expect(loadConfig({ env: HEADLESS_ENV }).headless).toMatchObject({
      proxyBindHost: '127.0.0.1',
      proxyConnectHost: 'host.docker.internal',
    });
  });

  it('reads both hosts, and treats blank as unset', () => {
    const set = {
      ...HEADLESS_ENV,
      FACTORY_MODEL_PROXY_BIND_HOST: '192.168.64.1',
      FACTORY_MODEL_PROXY_CONNECT_HOST: 'gateway.internal',
    };
    const blank = {
      ...HEADLESS_ENV,
      FACTORY_MODEL_PROXY_BIND_HOST: '',
      FACTORY_MODEL_PROXY_CONNECT_HOST: '',
    };

    expect(loadConfig({ env: set }).headless).toMatchObject({
      proxyBindHost: '192.168.64.1',
      proxyConnectHost: 'gateway.internal',
    });
    expect(loadConfig({ env: blank }).headless).toMatchObject({
      proxyBindHost: '127.0.0.1',
      proxyConnectHost: 'host.docker.internal',
    });
  });

  it('bind host 0.0.0.0 is refused at config time', () => {
    const message = errorMessage({ env: { ...HEADLESS_ENV, [BIND_VAR]: '0.0.0.0' } });

    expect(message).toContain(BIND_VAR);
  });

  it.each(['::', '[::]', '0:0:0:0:0:0:0:0', '::ffff:0.0.0.0', ' 0.0.0.0 '])(
    'refuses the wildcard spelling %j for the bind host',
    (host) => {
      expect(errorMessage({ env: { ...HEADLESS_ENV, [BIND_VAR]: host } })).toContain(BIND_VAR);
    },
  );
});

describe('loadConfig, the model pin', () => {
  it('reads FACTORY_AGENT_MODEL into agentModel', () => {
    const env = { ...HEADLESS_ENV, [MODEL_VAR]: 'claude-sonnet-5-5' };

    expect(loadConfig({ env }).headless?.agentModel).toBe('claude-sonnet-5-5');
  });

  it('leaves agentModel null when FACTORY_AGENT_MODEL is unset or blank', () => {
    expect(loadConfig({ env: HEADLESS_ENV }).headless?.agentModel).toBeNull();
    expect(
      loadConfig({ env: { ...HEADLESS_ENV, [MODEL_VAR]: '' } }).headless?.agentModel,
    ).toBeNull();
  });

  it('a model id with a space, slash or over 64 characters is refused at config time', () => {
    for (const model of [
      'claude sonnet',
      'anthropic/claude-sonnet-5-5',
      'a'.repeat(MAX_MODEL_LENGTH + 1),
    ]) {
      const message = errorMessage({ env: { ...HEADLESS_ENV, [MODEL_VAR]: model } });

      expect(message).toContain(MODEL_VAR);
      expect(message).not.toContain(model);
    }
  });

  it('accepts a 64-character id and refuses an uppercase letter or a leading dot or hyphen', () => {
    const longest = 'a'.repeat(MAX_MODEL_LENGTH);

    expect(
      loadConfig({ env: { ...HEADLESS_ENV, [MODEL_VAR]: longest } }).headless?.agentModel,
    ).toBe(longest);

    for (const model of ['Claude-Sonnet', '-claude', '.claude', 'claude\n']) {
      expect(errorMessage({ env: { ...HEADLESS_ENV, [MODEL_VAR]: model } })).toContain(MODEL_VAR);
    }
  });
});
