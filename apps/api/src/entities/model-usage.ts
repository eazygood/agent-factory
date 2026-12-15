import type { RunStatus } from '@agent-factory/contracts';

import { normalizeModelId, priceCall } from './model-prices.ts';

// What a normalized model id may look like before it is listed or stored: it can come from an
// upstream reply.
export const MODEL_ID = /^[a-z0-9][a-z0-9.\-]{0,63}$/;

export type CallUsage = {
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cacheReadTokens: number;
};

export type ModelUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  cacheReadTokens: number;
  modelCalls: number;
  unknownCalls: number;
  models: string[];
  // Null once any call had a model with no price; a sum with a hole in it is not a lower bound.
  costUsd: number | null;
};

export const EMPTY_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  modelCalls: 0,
  unknownCalls: 0,
  models: [],
  costUsd: 0,
};

// A null call is one whose usage could not be read: it adds no tokens, only the count.
// The model id is normalized before MODEL_ID tests it, and listed in that form: a slug such as
// `anthropic/claude-opus-5.5` lists as `claude-opus-5-5`; a dated id keeps its date.
export const addCall = ({
  usage,
  call,
}: {
  usage: ModelUsage;
  call: CallUsage | null;
}): ModelUsage => {
  if (call === null) {
    return { ...usage, unknownCalls: usage.unknownCalls + 1 };
  }

  const normalized = call.model === null ? null : normalizeModelId({ model: call.model });
  const model = normalized !== null && MODEL_ID.test(normalized) ? normalized : null;
  const price = priceCall({ call: { ...call, model } });
  const listed = model === null || usage.models.includes(model) ? [] : [model];

  return {
    inputTokens: usage.inputTokens + call.inputTokens,
    outputTokens: usage.outputTokens + call.outputTokens,
    cacheWrite5mTokens: usage.cacheWrite5mTokens + call.cacheWrite5mTokens,
    cacheWrite1hTokens: usage.cacheWrite1hTokens + call.cacheWrite1hTokens,
    cacheReadTokens: usage.cacheReadTokens + call.cacheReadTokens,
    modelCalls: usage.modelCalls + 1,
    unknownCalls: usage.unknownCalls,
    models: [...usage.models, ...listed],
    costUsd: usage.costUsd === null || price === null ? null : usage.costUsd + price,
  };
};

export type UsageState = 'live' | 'exact' | 'at_least';

export const usageStateOf = ({
  status,
  usageFinalAt,
  unknownCalls,
}: {
  status: RunStatus;
  usageFinalAt: Date | null;
  unknownCalls: number;
}): UsageState => {
  if (usageFinalAt === null) {
    return status === 'running' ? 'live' : 'at_least';
  }

  return unknownCalls === 0 ? 'exact' : 'at_least';
};
