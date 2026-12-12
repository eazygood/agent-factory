import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGithubApp } from '../../src/adapters/github/github-app-adapter.ts';
import { GITHUB_REQUEST_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import type { CallLimits } from '../../src/entities/run-ports.ts';
import { createFakeGithub } from '../support/fake-github.ts';
import { TEST_PRIVATE_KEY_PEM } from '../support/github-app-keys.ts';
import { APP_ID, setupGithubApp as setup } from '../support/github-app-setup.ts';

const LOWER_TIMEOUT_MS = 5_000;
const ABOVE_CAP_TIMEOUT_MS = GITHUB_REQUEST_TIMEOUT_MS * 4;
const NOW_SECONDS = 1_700_000_000;
const SLUG_REPLY = { body: { slug: 'agent-factory' } };
const REPLIES = {
  'GET /app': SLUG_REPLY,
  'GET /users/agent-factory[bot]': { body: { id: 555 } },
};
const PATHS = ['/app', '/users/agent-factory[bot]'];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createGithubApp.botIdentity signals', () => {
  it('gives both requests of a lookup the caller signal', async () => {
    const { app, calls } = setup({ replies: REPLIES });
    const controller = new AbortController();

    await app.botIdentity({ signal: controller.signal });

    expect(calls.map(({ path }) => path)).toEqual(PATHS);
    expect(calls.map(({ signal }) => signal?.aborted)).toEqual([false, false]);

    controller.abort();

    expect(calls.map(({ signal }) => signal?.aborted)).toEqual([true, true]);
  });

  it('rejects with the reason of a signal aborted before the call, and makes no request', async () => {
    const { app, calls } = setup({ replies: REPLIES });
    const reason = new Error('operator stop');

    await expect(app.botIdentity({ signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(calls).toHaveLength(0);
  });

  it('makes no second request when the signal aborts after the first answer', async () => {
    const controller = new AbortController();
    const fake = createFakeGithub({ replies: REPLIES });
    const app = createGithubApp({
      appId: APP_ID,
      privateKeyPem: TEST_PRIVATE_KEY_PEM,
      nowSeconds: () => NOW_SECONDS,
      fetch: async (url, init) => {
        const response = await fake.fetch(url, init);

        controller.abort();

        return response;
      },
    });

    await expect(app.botIdentity({ signal: controller.signal })).rejects.toThrow();
    expect(fake.calls.map(({ path }) => path)).toEqual(['/app']);
  });

  it('does not keep a lookup its caller stopped, so the next call asks again', async () => {
    const { app, calls } = setup({
      replies: { ...REPLIES, 'GET /app': [{ hang: true }, SLUG_REPLY] },
    });
    const controller = new AbortController();
    const stopped = expect(app.botIdentity({ signal: controller.signal })).rejects.toThrow();

    await vi.waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();
    await stopped;

    await expect(app.botIdentity()).resolves.toMatchObject({ name: 'agent-factory[bot]' });
    expect(calls.map(({ path }) => path)).toEqual(['/app', '/app', '/users/agent-factory[bot]']);
  });

  it('returns the cached identity with no request, even for an aborted signal', async () => {
    const { app, calls } = setup({ replies: REPLIES });
    const first = await app.botIdentity();

    await expect(app.botIdentity({ signal: AbortSignal.abort() })).resolves.toBe(first);
    expect(calls).toHaveLength(2);
  });
});

describe('createGithubApp.botIdentity timeouts', () => {
  const CASES: { name: string; limits: CallLimits | undefined; expected: number }[] = [
    {
      name: 'a caller timeout below the cap',
      limits: { timeoutMs: LOWER_TIMEOUT_MS },
      expected: LOWER_TIMEOUT_MS,
    },
    {
      name: 'a caller timeout above the cap',
      limits: { timeoutMs: ABOVE_CAP_TIMEOUT_MS },
      expected: GITHUB_REQUEST_TIMEOUT_MS,
    },
    { name: 'no caller timeout', limits: {}, expected: GITHUB_REQUEST_TIMEOUT_MS },
    { name: 'no limits at all', limits: undefined, expected: GITHUB_REQUEST_TIMEOUT_MS },
  ];

  it.each(CASES)(
    'gives both requests the right timeout for $name',
    async ({ limits, expected }) => {
      const timeout = vi.spyOn(AbortSignal, 'timeout');
      const { app } = setup({ replies: REPLIES });

      await app.botIdentity(limits);

      expect(timeout.mock.calls).toEqual([[expected], [expected]]);
    },
  );
});
