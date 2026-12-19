import { afterEach, describe, expect, it, vi } from 'vitest';

import { pricedCall, type ModelUsage } from '../../src/entities/model-usage.ts';
import type { MeteredCall } from '../../src/entities/run-tracing.ts';
import { respondBytes, respondParts } from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';
import { CALL_1_STREAM, CALL_1_USAGE } from './usage-meter-fixtures.ts';

const CALL_THREW = 'model proxy call callback threw';
const CANARY = 'call-sink-canary-text';
const UNREADABLE_BODY = '{"id":"msg_1","type":"message"}';

afterEach(stopHarnesses);

describe('model proxy call handoff', () => {
  it('each metered call reaches onCall with its times, model, tokens and cost', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const before = new Date();

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));
    await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    await proxy.closeSession({ runId: session.runId });

    const after = new Date();
    const { model, ...tokens } = CALL_1_USAGE;

    expect(session.onCall).toHaveBeenCalledTimes(1);
    expect(session.onCall).toHaveBeenCalledWith({
      startedAt: expect.any(Date) as Date,
      endedAt: expect.any(Date) as Date,
      model,
      tokens,
      costUsd: pricedCall({ call: CALL_1_USAGE }).costUsd,
    });

    const [call] = session.onCall.mock.calls[0] as [MeteredCall];

    expect(call.costUsd).toBeGreaterThan(0);
    expect(call.startedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(call.endedAt.getTime()).toBeGreaterThanOrEqual(call.startedAt.getTime());
    expect(call.endedAt.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it('the call spans the upstream reply, from the request to its last byte', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();

    fake.respondWith(
      respondParts({ parts: [CALL_1_STREAM.slice(0, 40), gate, CALL_1_STREAM.slice(40)] }),
    );

    const reply = callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));

    const releasedAt = new Date();

    release();
    await reply;
    await proxy.closeSession({ runId: session.runId });

    const [call] = session.onCall.mock.calls[0] as [MeteredCall];

    expect(call.startedAt.getTime()).toBeLessThanOrEqual(releasedAt.getTime());
    expect(call.endedAt.getTime()).toBeGreaterThanOrEqual(releasedAt.getTime());
  });

  it('a call whose usage cannot be read reaches onCall as unknown', async () => {
    const { fake, open, proxy } = await startHarness();
    const session = open();

    fake.respondWith(respondBytes({ body: UNREADABLE_BODY }));
    await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    await proxy.closeSession({ runId: session.runId });

    expect(session.onCall).toHaveBeenCalledTimes(1);
    expect(session.onCall).toHaveBeenCalledWith({
      startedAt: expect.any(Date) as Date,
      endedAt: expect.any(Date) as Date,
      model: null,
      tokens: null,
      costUsd: null,
    });
  });

  it('onCall runs after onUsage has the call totals', async () => {
    const { fake, open, proxy } = await startHarness();
    const order: string[] = [];
    const onUsage = vi.fn<(usage: ModelUsage) => void>(() => {
      order.push('onUsage');
    });
    const onCall = vi.fn<(call: MeteredCall) => void>(() => {
      order.push('onCall');
    });
    const session = open({ onUsage, onCall });

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));
    await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    await proxy.closeSession({ runId: session.runId });

    expect(order).toEqual(['onUsage', 'onCall']);
  });

  it('an onCall that throws changes nothing the agent sees', async () => {
    const quiet = await startHarness();
    const quietSession = quiet.open();

    quiet.fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));

    const expected = await callProxy({
      baseUrl: quietSession.baseUrl,
      headers: quietSession.authHeaders,
    });

    const { fake, open, proxy, logger } = await startHarness();
    const onCall = vi.fn<(call: MeteredCall) => void>(() => {
      throw new Error(CANARY);
    });
    const session = open({ onCall });

    fake.respondWith(respondParts({ parts: [CALL_1_STREAM] }));

    const reply = await callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });
    const { usage } = await proxy.closeSession({ runId: session.runId });

    expect(onCall).toHaveBeenCalledTimes(1);
    expect(reply.status).toBe(expected.status);
    expect(reply.truncated).toBe(false);
    expect(reply.body.equals(expected.body)).toBe(true);
    expect(usage.modelCalls).toBe(1);
    expect(session.onUsage).toHaveBeenCalledTimes(1);
    expect(logger.entries.map(({ message }) => message)).toEqual([CALL_THREW]);
    expect(logger.text()).not.toContain(CANARY);
  });
});
