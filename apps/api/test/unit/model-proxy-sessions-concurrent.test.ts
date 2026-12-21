import { afterEach, describe, expect, it } from 'vitest';

import { addCall, EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondParts, type UpstreamResponder } from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import {
  CALL_1_STREAM,
  CALL_1_USAGE,
  OPUS_MODEL,
  callOf,
  deltaEvent,
  startEvent,
  stream,
} from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };
const SPLIT_AT = 60;
const RUN_ONE = 1;
const RUN_TWO = 2;
const MAX_TOKENS = 1_024;

const RUN_TWO_STREAM = stream({
  events: [
    startEvent({ model: OPUS_MODEL, usage: { input_tokens: 7, output_tokens: 1 } }),
    deltaEvent({ usage: { input_tokens: 7, output_tokens: 3 } }),
  ],
});
const RUN_TWO_USAGE = callOf({ model: OPUS_MODEL, inputTokens: 7, outputTokens: 3 });

afterEach(stopHarnesses);

const bodyFrom = ({ run }: { run: 'one' | 'two' }): string =>
  JSON.stringify({ model: OPUS_MODEL, max_tokens: MAX_TOKENS, run });

describe('model proxy sessions in flight together', () => {
  it('counts two gated streams each to its own run, and refuses a stand-in whose run is closing', async () => {
    const { fake, open, proxy } = await startHarness();
    const one = open({ runId: RUN_ONE });
    const two = open({ runId: RUN_TWO });
    const gates = { one: Promise.withResolvers<void>(), two: Promise.withResolvers<void>() };
    const streams = { one: CALL_1_STREAM, two: RUN_TWO_STREAM };
    // The request body says which run sent it: upstream sees only the real key.
    const gated: UpstreamResponder = ({ request, res }) => {
      const { run } = JSON.parse(request.body.toString()) as { run: 'one' | 'two' };

      return respondParts({
        parts: [streams[run].slice(0, SPLIT_AT), gates[run].promise, streams[run].slice(SPLIT_AT)],
      })({ request, res });
    };

    fake.respondWith(gated);

    const pendingOne = callProxy({
      baseUrl: one.baseUrl,
      headers: one.authHeaders,
      body: bodyFrom({ run: 'one' }),
    });
    const pendingTwo = callProxy({
      baseUrl: two.baseUrl,
      headers: two.authHeaders,
      body: bodyFrom({ run: 'two' }),
    });

    await waitFor({ check: () => Promise.resolve(fake.requests.length === 2), ...WAIT });

    let closed = false;
    const closing = proxy.closeSession({ runId: RUN_ONE }).then(({ usage }) => {
      closed = true;

      return usage;
    });
    const refused = await callProxy({ baseUrl: one.baseUrl, headers: one.authHeaders });

    expect(refused.status).toBe(401);
    expect(fake.requests).toHaveLength(2);
    expect(closed).toBe(false);

    gates.two.resolve();

    expect((await pendingTwo).body.toString()).toBe(RUN_TWO_STREAM);
    expect(two.onUsage).toHaveBeenCalledTimes(1);
    expect(one.onUsage).not.toHaveBeenCalled();
    expect(closed).toBe(false);

    gates.one.resolve();

    expect((await pendingOne).body.toString()).toBe(CALL_1_STREAM);
    expect(await closing).toEqual(addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE }));
    expect((await proxy.closeSession({ runId: RUN_TWO })).usage).toEqual(
      addCall({ usage: EMPTY_USAGE, call: RUN_TWO_USAGE }),
    );
    expect(one.onUsage).toHaveBeenCalledTimes(1);
    expect(two.onUsage).toHaveBeenCalledTimes(1);
  });
});
