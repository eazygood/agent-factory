import { pricedCall, type CallUsage } from '../../entities/model-usage.ts';
import type { MeteredCall } from '../../entities/run-tracing.ts';

// Tokens are picked field by field: spreading the call would carry its raw model id along.
export const meteredCall = ({
  call,
  startedAt,
  endedAt,
}: {
  call: CallUsage | null;
  startedAt: Date;
  endedAt: Date;
}): MeteredCall => {
  if (call === null) {
    return { startedAt, endedAt, model: null, tokens: null, costUsd: null };
  }

  const { model, costUsd } = pricedCall({ call });

  return {
    startedAt,
    endedAt,
    model,
    tokens: {
      inputTokens: call.inputTokens,
      outputTokens: call.outputTokens,
      cacheWrite5mTokens: call.cacheWrite5mTokens,
      cacheWrite1hTokens: call.cacheWrite1hTokens,
      cacheReadTokens: call.cacheReadTokens,
    },
    costUsd,
  };
};
