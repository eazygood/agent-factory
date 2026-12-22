import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { REDACTED_PLACEHOLDER } from '../../src/entities/run-constants.ts';
import type { TelegramContext } from '../../src/entities/telegram.ts';
import {
  assertSlugMatchesGithubApp,
  createTelegramRuntime,
} from '../../src/telegram-bot/telegram-runtime.ts';
import type { TelegramRuntime } from '../../src/telegram-bot/telegram-runtime.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { GITHUB_ENV } from '../support/headless-env.ts';
import { recordingLogger } from '../support/headless-worker-fixtures.ts';

const BOT_TOKEN = '123456789:test-token-0123456789-abcdefghijklmnop';
const ALLOWED_USER_ID = 424242;
const APP_SLUG = 'Agent-Factory-Dev';
const KEY_MESSAGE = 'Could not read the file named by GITHUB_APP_PRIVATE_KEY_PATH';
const NOT_CONFIGURED_MESSAGE =
  'TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED_USER_ID must be set to run the Telegram bot';
const SLUG_MISMATCH_MESSAGE = 'GITHUB_APP_SLUG does not name the GitHub App the bot acts as';
const SLUG_LOOKUP_MESSAGE = 'Could not read the slug of the GitHub App from GitHub';
const EXPECTED_BOT_LOGIN = 'agent-factory-dev[bot]';
const LOOKUP_SECRET = 'Bad credentials for installation token ghs_secret';

describe('createTelegramRuntime', () => {
  let keyDirectory: string;
  let keyPath: string;
  const runtimes: TelegramRuntime[] = [];

  const create = ({ env }: { env: NodeJS.ProcessEnv }) => {
    const runtime = createTelegramRuntime({ env });

    runtimes.push(runtime);

    return runtime;
  };

  const telegramEnv = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
    ...GITHUB_ENV,
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_ALLOWED_USER_ID: String(ALLOWED_USER_ID),
    GITHUB_APP_ID: '12345',
    GITHUB_APP_PRIVATE_KEY_PATH: keyPath,
    GITHUB_APP_SLUG: APP_SLUG,
    ...overrides,
  });

  const messageOf = ({ env }: { env: NodeJS.ProcessEnv }): string => {
    try {
      create({ env });
    } catch (error) {
      return (error as Error).message;
    }

    return '';
  };

  beforeEach(() => {
    keyDirectory = mkdtempSync(join(tmpdir(), 'telegram-runtime-'));
    keyPath = join(keyDirectory, 'app.pem');
    writeFileSync(keyPath, TEST_PRIVATE_KEY_PEM);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(runtimes.splice(0).map(({ db }) => db.destroy()));
    rmSync(keyDirectory, { recursive: true, force: true });
  });

  it('the runtime refuses to start without telegram configuration', () => {
    expect(messageOf({ env: {} })).toBe(NOT_CONFIGURED_MESSAGE);
    expect(messageOf({ env: GITHUB_ENV })).toBe(NOT_CONFIGURED_MESSAGE);
  });

  it('the runtime refuses to start without GITHUB_APP_SLUG', () => {
    const message = messageOf({ env: telegramEnv({ GITHUB_APP_SLUG: undefined }) });

    expect(message).toContain('GITHUB_APP_SLUG');
    expect(message).not.toContain(BOT_TOKEN);
  });

  it('builds the context from the configuration without any request', () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal('fetch', fetchSpy);

    const runtime = create({
      env: telegramEnv({
        FACTORY_DASHBOARD_URL: 'http://localhost:5173/',
        TELEGRAM_DEFAULT_REPO: 'Owner/Name',
      }),
    });

    expect(runtime.expectedBotLogin).toBe('agent-factory-dev[bot]');
    expect(runtime.ctx).toMatchObject({
      allowedUserId: ALLOWED_USER_ID,
      dashboardUrl: 'http://localhost:5173',
      defaultRepo: { owner: 'Owner', name: 'Name' },
      log: runtime.logger,
    });
    expect(Object.keys(runtime.ctx.telegram).sort()).toEqual([
      'answerButton',
      'getUpdates',
      'removeButtons',
      'sendMessage',
    ]);
    expect(Object.keys(runtime.ctx.github).sort()).toEqual([
      'addLabel',
      'appSlug',
      'createIssue',
      'mintIssuesToken',
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the logger redacts the bot token from every level, an error included', () => {
    const { logger } = create({ env: telegramEnv() });
    const urlError = new Error(`request to https://api.telegram.org/bot${BOT_TOKEN}/getMe failed`, {
      cause: new Error(`socket closed for ${BOT_TOKEN}`),
    });
    const printed: string[] = [];
    const record = (...args: unknown[]) => printed.push(args.join(' '));

    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'warn').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
    logger.info({ note: BOT_TOKEN }, 'info line');
    logger.warn({ error: urlError }, 'warn line');
    logger.error({ error: urlError }, 'error line');

    expect(printed).toHaveLength(['info', 'warn', 'error'].length);
    expect(printed.join('\n')).toContain(REDACTED_PLACEHOLDER);
    expect(printed.join('\n')).toContain('request to https://api.telegram.org/bot');
    expect(printed.join('\n')).not.toContain(BOT_TOKEN);
  });

  it('fails with the worker fixed message for an unreadable key path', () => {
    const missing = join(keyDirectory, 'missing.pem');
    const message = messageOf({ env: telegramEnv({ GITHUB_APP_PRIVATE_KEY_PATH: missing }) });

    expect(message).toBe(KEY_MESSAGE);
    expect(message).not.toContain('ENOENT');
    expect(message).not.toContain(missing);
  });
});

describe('assertSlugMatchesGithubApp', () => {
  const setup = ({ appSlug }: { appSlug: () => Promise<string> }) => {
    const logger = recordingLogger();
    const ctx = { github: { appSlug }, log: logger } as unknown as TelegramContext;

    return {
      logger,
      assertSlug: () => assertSlugMatchesGithubApp({ ctx, expectedBotLogin: EXPECTED_BOT_LOGIN }),
    };
  };

  it('accepts the slug GitHub reports whatever its case', async () => {
    const { assertSlug } = setup({ appSlug: () => Promise.resolve('AGENT-factory-DEV') });

    await expect(assertSlug()).resolves.toBeUndefined();
  });

  it('refuses a slug that names another app, with a fixed message', async () => {
    const { assertSlug } = setup({ appSlug: () => Promise.resolve('someone-elses-app') });

    await expect(assertSlug()).rejects.toThrow(new Error(SLUG_MISMATCH_MESSAGE));
  });

  it('turns a failed lookup into a fixed message that carries nothing GitHub said', async () => {
    const { logger, assertSlug } = setup({
      appSlug: () => Promise.reject(new Error(LOOKUP_SECRET)),
    });
    const failure = await assertSlug().then(
      () => null,
      (error: unknown) => error as Error,
    );

    expect(failure).toEqual(new Error(SLUG_LOOKUP_MESSAGE));
    expect(failure?.cause).toBeUndefined();
    expect(JSON.stringify(logger.entries)).not.toContain(LOOKUP_SECRET);
    expect(logger.at('error')).toHaveLength(1);
  });
});
