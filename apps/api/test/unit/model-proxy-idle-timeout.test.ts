import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';

import { addCall, EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondParts, type UpstreamResponder } from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import {
  CALL_1_STREAM,
  CALL_1_USAGE,
  OPUS_MODEL,
  frame,
  startEvent,
} from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };
const IDLE_TIMEOUT_MS = 400;
const QUIET_TIMEOUT_MS = 150;
const TRICKLE_GAP_MS = 100;
const TRICKLE_PARTS = 6;
const SMALL_START = frame({
  event: startEvent({ model: OPUS_MODEL, usage: { input_tokens: 5, output_tokens: 1 } }),
});

// Every gap is shorter than the timeout, the whole stream is longer than it.
const trickle =
  ({ text }: { text: string }): UpstreamResponder =>
  async ({ res }) => {
    const size = Math.ceil(text.length / TRICKLE_PARTS);

    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();

    for (let at = 0; at < text.length; at += size) {
      res.write(text.slice(at, at + size));
      await sleep(TRICKLE_GAP_MS);
    }

    res.end();
  };

afterEach(stopHarnesses);

describe('model proxy upstream timeout is a limit on silence', () => {
  it('does not cut a stream that keeps sending data past the timeout', async () => {
    const { fake, open, proxy } = await startHarness({
      limits: { upstreamTimeoutMs: IDLE_TIMEOUT_MS },
    });
    const session = open();
    const startedAt = Date.now();

    fake.respondWith(trickle({ text: CALL_1_STREAM }));

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(Date.now() - startedAt).toBeGreaterThan(IDLE_TIMEOUT_MS);
    expect(reply.truncated).toBe(false);
    expect(reply.body.toString()).toBe(CALL_1_STREAM);
    expect((await proxy.closeSession({ runId: session.runId })).usage).toEqual(
      addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }),
    );
  });

  it('cuts a stream that goes quiet after its headers, keeping the usage seen so far', async () => {
    const { fake, open, proxy, logger } = await startHarness({
      limits: { upstreamTimeoutMs: QUIET_TIMEOUT_MS },
    });
    const session = open();

    fake.respondWith(respondParts({ parts: [SMALL_START, new Promise<void>(() => undefined)] }));

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    expect(reply.status).toBe(200);
    expect(reply.truncated).toBe(true);
    await waitFor({
      check: () => Promise.resolve(fake.requests[0]?.closedEarly === true),
      ...WAIT,
    });
    expect((await proxy.closeSession({ runId: session.runId })).usage).toMatchObject({
      modelCalls: 1,
      unknownCalls: 0,
      inputTokens: 5,
      outputTokens: 1,
    });
    expect(session.onUsage).toHaveBeenCalledTimes(1);
    expect(logger.entries.map((entry) => entry.details)).toContainEqual({
      reason: 'upstream_timeout',
    });
  });
});
