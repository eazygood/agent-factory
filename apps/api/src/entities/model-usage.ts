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

// The one place a call's model id is normalized, checked against MODEL_ID and priced, so the
// dashboard's totals and a trace's call spans never disagree. The id is normalized before MODEL_ID
// tests it: a slug such as `anthropic/claude-opus-5.5` becomes `claude-opus-5-5`; a dated id keeps
// its date. An id that fails the check is null, and so is the cost of a model with no price.
export const pricedCall = ({
  call,
}: {
  call: CallUsage;
}): { model: string | null; costUsd: number | null } => {
  const normalized = call.model === null ? null : normalizeModelId({ model: call.model });
  const model = normalized !== null && MODEL_ID.test(normalized) ? normalized : null;

  return { model, costUsd: priceCall({ call: { ...call, model } }) };
};

// A null call is one whose usage could not be read: it adds no tokens, only the count.
// The model is listed in the form `pricedCall` gives it.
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

  const { model, costUsd: price } = pricedCall({ call });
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

// A run's usage is the total of its agent sessions: `base` is what the earlier sessions summed to,
// `session` is the running total of the one that is open. A cost unknown on either side stays
// unknown, since a sum with a hole in it is not a lower bound.
export const addModelUsage = ({
  base,
  session,
}: {
  base: ModelUsage;
  session: ModelUsage;
}): ModelUsage => ({
  inputTokens: base.inputTokens + session.inputTokens,
  outputTokens: base.outputTokens + session.outputTokens,
  cacheWrite5mTokens: base.cacheWrite5mTokens + session.cacheWrite5mTokens,
  cacheWrite1hTokens: base.cacheWrite1hTokens + session.cacheWrite1hTokens,
  cacheReadTokens: base.cacheReadTokens + session.cacheReadTokens,
  modelCalls: base.modelCalls + session.modelCalls,
  unknownCalls: base.unknownCalls + session.unknownCalls,
  models: [...new Set([...base.models, ...session.models])].sort(),
  costUsd:
    base.costUsd === null || session.costUsd === null ? null : base.costUsd + session.costUsd,
});

export type UsageState = 'live' | 'exact' | 'at_least';

// usageIncomplete: a session's usage was lost, so the totals are a floor however the run ended.
export const usageStateOf = ({
  status,
  usageFinalAt,
  unknownCalls,
  usageIncomplete,
}: {
  status: RunStatus;
  usageFinalAt: Date | null;
  unknownCalls: number;
  usageIncomplete: boolean;
}): UsageState => {
  if (usageIncomplete) {
    return 'at_least';
  }

  if (usageFinalAt === null) {
    return status === 'running' ? 'live' : 'at_least';
  }

  return unknownCalls === 0 ? 'exact' : 'at_least';
};
