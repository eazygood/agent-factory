import { NO_CLAIM_TRACE, type RunTracingPort } from '../../entities/run-tracing.ts';

// Tracing is off: no trace id is stored at claim, so the API shows no trace link either.
export const createNoTracing = (): RunTracingPort => ({
  newTraceId: () => null,
  startClaim: () => NO_CLAIM_TRACE,
  shutdown: () => Promise.resolve(),
});
