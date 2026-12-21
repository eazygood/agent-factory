import { setTimeout as sleep } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { addCall, EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import { respondParts } from '../support/fake-anthropic.ts';
import {
  callProxy,
  readReply,
  startCall,
  startHarness,
  stopHarnesses,
} from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import {
  CALL_1_STREAM,
  CALL_1_USAGE,
  OPUS_MODEL,
  deltaEvent,
  startEvent,
  stream,
} from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };
// Long enough for a stray callback to land: the proxy's own work after a reply is microtasks.
const QUIET_MS = 100;
const SPLIT_AT = 60;
const RUN_ID = 1;

const START_FRAME = stream({
  events: [startEvent({ model: OPUS_MODEL, usage: { input_tokens: 3, output_tokens: 1 } })],
});
const REST_FRAME = stream({
  events: [deltaEvent({ usage: { input_tokens: 3, output_tokens: 9 } })],
});

afterEach(stopHarnesses);

// What the run's usage saver relies on: once closeSession has resolved, onUsage never fires for
// that run again, so a live save can never land after the final one.
describe('model proxy: onUsage and closeSession', () => {
  it('never calls onUsage after closeSession resolves, and the resolved totals include the call in flight', async () => {
    const { fake, open, proxy } = await startHarness();
    const order: string[] = [];
    const onUsage = vi.fn<(usage: ModelUsage) => void>(() => {
      order.push('usage');
    });
    const session = open({ runId: RUN_ID, onUsage });
    const gate = Promise.withResolvers<void>();

    fake.respondWith(
      respondParts({
        parts: [CALL_1_STREAM.slice(0, SPLIT_AT), gate.promise, CALL_1_STREAM.slice(SPLIT_AT)],
      }),
    );

    const pending = callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    await waitFor({ check: () => Promise.resolve(fake.requests.length === 1), ...WAIT });

    const closing = proxy.closeSession({ runId: RUN_ID }).then(({ usage }) => {
      order.push('closed');

      return usage;
    });

    await sleep(QUIET_MS);

    expect(order).toEqual([]);

    gate.resolve();

    const totals = await closing;

    expect(order).toEqual(['usage', 'closed']);
    expect(totals).toEqual(addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }));
    expect(onUsage).toHaveBeenLastCalledWith(totals);
    expect((await pending).body.toString()).toBe(CALL_1_STREAM);

    await sleep(QUIET_MS);

    expect(order).toEqual(['usage', 'closed']);
  });

  it('counts a call whose client hung up mid-stream before closeSession resolves, not after', async () => {
    const { fake, open, proxy } = await startHarness();
    const order: string[] = [];
    const onUsage = vi.fn<(usage: ModelUsage) => void>(() => {
      order.push('usage');
    });
    const session = open({ runId: RUN_ID, onUsage });
    const never = Promise.withResolvers<void>();

    fake.respondWith(respondParts({ parts: [START_FRAME, never.promise, REST_FRAME] }));

    const { request, response } = startCall({
      baseUrl: session.baseUrl,
      headers: session.authHeaders,
    });
    const reply = readReply({ response: await response });

    await waitFor({ check: () => Promise.resolve(fake.requests.length === 1), ...WAIT });

    const closing = proxy.closeSession({ runId: RUN_ID }).then(({ usage }) => {
      order.push('closed');

      return usage;
    });

    request.destroy();

    const totals = await closing;

    expect(order).toEqual(['usage', 'closed']);
    expect(onUsage).toHaveBeenLastCalledWith(totals);
    expect(totals.modelCalls).toBe(1);
    expect((await reply).truncated).toBe(true);

    await sleep(QUIET_MS);

    expect(order).toEqual(['usage', 'closed']);
    never.resolve();
  });
});
