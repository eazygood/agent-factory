import { afterEach, describe, expect, it, vi } from 'vitest';

import { createModelProxy } from '../../src/adapters/model/model-proxy.ts';
import { ANTHROPIC_KEY } from '../support/headless-env.ts';

describe('the model proxy address', () => {
  const proxy = createModelProxy({
    credential: { kind: 'api_key', value: ANTHROPIC_KEY },
    bindHost: '127.0.0.1',
    connectHost: 'host.docker.internal',
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  });

  afterEach(() => proxy.stop());

  it('is refused before start', () => {
    expect(() => proxy.upstreamAddress()).toThrow(/not started/);
  });

  it('is the connect host and the bound port, the one the sessions use', async () => {
    await proxy.start();
    const { env } = proxy.openSession({
      runId: 1,
      allowance: 1,
      onUsage: vi.fn(),
      onCall: vi.fn(),
    });

    expect(proxy.upstreamAddress()).toMatch(/^host\.docker\.internal:\d+$/);
    expect(env.ANTHROPIC_BASE_URL).toBe(`http://${proxy.upstreamAddress()}`);
  });
});
