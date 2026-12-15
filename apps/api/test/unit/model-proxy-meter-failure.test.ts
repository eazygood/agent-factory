import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as UsageMeterModule from '../../src/adapters/model-proxy/usage-meter.ts';
import { addCall, EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import { respondParts } from '../support/fake-anthropic.ts';
import { callProxy, startHarness, stopHarnesses } from '../support/model-proxy-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import { CALL_1_STREAM, CALL_1_USAGE } from './usage-meter-fixtures.ts';

const WAIT = { timeoutMs: 2_000, intervalMs: 10 };

// The real meter, wrapped so that one of its two methods can be made to throw. The hoisted
// object is the only thing the factory may touch before the test file's own constants exist.
const meterFault = vi.hoisted(() => ({
  throwOn: null as 'push' | 'finish' | null,
  canary: 'METER-CANARY-error-text',
}));

vi.mock('../../src/adapters/model-proxy/usage-meter.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof UsageMeterModule>();

  return {
    ...actual,
    createUsageMeter: (input: Parameters<typeof actual.createUsageMeter>[0]) => {
      const meter = actual.createUsageMeter(input);

      return {
        push: (chunk: Parameters<typeof meter.push>[0]) => {
          if (meterFault.throwOn === 'push') {
            throw new Error(meterFault.canary);
          }

          meter.push(chunk);
        },
        finish: () => {
          if (meterFault.throwOn === 'finish') {
            throw new Error(meterFault.canary);
          }

          return meter.finish();
        },
      };
    },
  };
});

const uncaught: Error[] = [];
const onUncaught = (error: Error): void => {
  uncaught.push(error);
};

beforeEach(() => {
  process.on('uncaughtException', onUncaught);
});

afterEach(async () => {
  process.off('uncaughtException', onUncaught);
  uncaught.length = 0;
  meterFault.throwOn = null;
  await stopHarnesses();
});

const CASES = [
  { throwOn: 'push', encoding: 'identity' },
  { throwOn: 'push', encoding: 'gzip' },
  { throwOn: 'finish', encoding: 'identity' },
  { throwOn: 'finish', encoding: 'gzip' },
] as const;

describe('model proxy with a meter that throws', () => {
  it.each(CASES)(
    'a meter that throws on $throwOn ($encoding reply): the reply arrives intact, the call counts as unknown',
    async ({ throwOn, encoding }) => {
      const { fake, open, proxy, logger } = await startHarness();
      const session = open();
      const reply = encoding === 'gzip' ? gzipSync(CALL_1_STREAM) : Buffer.from(CALL_1_STREAM);
      const headers: Record<string, string> =
        encoding === 'gzip' ? { 'content-encoding': 'gzip' } : {};
      const send = () => callProxy({ baseUrl: session.baseUrl, headers: session.authHeaders });

      fake.respondWith(
        respondParts({ headers, parts: [reply.subarray(0, 40), reply.subarray(40)] }),
      );
      await send();
      // A gzip reply is counted a moment after its last byte reaches the client.
      await waitFor({
        check: () => Promise.resolve(session.onUsage.mock.calls.length === 1),
        ...WAIT,
      });
      meterFault.throwOn = throwOn;

      const failed = await send();
      const usage = await proxy.closeSession({ runId: session.runId });
      const afterFirst = addCall({ usage: EMPTY_USAGE, call: CALL_1_USAGE });

      expect(failed.status).toBe(200);
      expect(failed.truncated).toBe(false);
      expect(failed.body.equals(reply)).toBe(true);
      expect(usage).toEqual({ ...afterFirst, unknownCalls: afterFirst.unknownCalls + 1 });
      expect(session.onUsage).toHaveBeenCalledTimes(2);
      expect(session.onUsage).toHaveBeenLastCalledWith(usage);
      expect(uncaught).toEqual([]);
      expect(logger.text()).not.toContain(meterFault.canary);
    },
  );
});
