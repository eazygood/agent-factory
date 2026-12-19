import { createNoTracing } from '../../src/adapters/tracing/no-tracing-adapter.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import type { ModelAccessPort } from '../../src/entities/run-ports.ts';
import type { ClaimTrace, MeteredCall, RunTracingPort } from '../../src/entities/run-tracing.ts';
import { pricedCall } from './trace-capture.ts';

const TRACE_ID_LENGTH = 32;
const CALLS_PER_SESSION = 2;

// What a worker with tracing on stores at claim.
export const TRACE_ID = 'c'.repeat(TRACE_ID_LENGTH);
export const TRACE_ID_FORMAT = /^[0-9a-f]{32}$/;

// Hands each session two metered calls before it closes the session, as the proxy does once the
// agent's calls are done.
export const meteringModelAccess = ({
  callsPerSession = CALLS_PER_SESSION,
}: { callsPerSession?: number } = {}): Partial<ModelAccessPort> => {
  let onCall: ((call: MeteredCall) => void) | null = null;

  return {
    open: (input) => {
      onCall = input.onCall;

      return { env: {}, billing: 'api_key', secrets: [] };
    },
    close: () => {
      for (let call = 0; call < callsPerSession; call += 1) {
        onCall?.(pricedCall());
      }

      return Promise.resolve({ usage: EMPTY_USAGE, refusal: null });
    },
  };
};

const traceBroke = (): never => {
  throw new Error('trace broke');
};

// A tracing port with a bug in every method of its claim trace, as a span processor that throws
// would leave it.
export const throwingTracing = (): RunTracingPort => {
  const trace: ClaimTrace = {
    startSession: traceBroke,
    recordModelCall: traceBroke,
    recordSessionUsage: traceBroke,
    endSession: traceBroke,
    recordCheck: traceBroke,
    recordPublish: traceBroke,
    end: traceBroke,
  };

  return { ...createNoTracing(), startClaim: () => trace };
};

// A tracing port whose claim cannot even start, as a bug in the tracer's setup would leave it.
export const unstartableTracing = (): RunTracingPort => ({
  ...createNoTracing(),
  startClaim: traceBroke,
});
