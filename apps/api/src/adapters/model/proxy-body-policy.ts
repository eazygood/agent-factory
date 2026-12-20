import { maxOutputPricePerToken } from '../../entities/model-prices.ts';
import {
  MAX_OUTPUT_TOKENS_PER_CALL,
  MIN_AFFORDABLE_OUTPUT_TOKENS,
  MIN_THINKING_BUDGET_TOKENS,
  THINKING_HEADROOM_TOKENS,
} from './proxy-constants.ts';

type JsonObject = Record<string, unknown>;

export type BodyPolicy =
  | { kind: 'forward'; body: Buffer }
  | { kind: 'refuse'; reason: 'unpriced_model' | 'allowance_spent' | 'unreadable_request' };

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseObject = ({ body }: { body: Buffer }): JsonObject | null => {
  try {
    const parsed: unknown = JSON.parse(body.toString());

    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

// Lowers a thinking budget that would leave the answer no room. Returns whether it changed one.
const fitThinkingBudget = ({
  request,
  maxTokens,
}: {
  request: JsonObject;
  maxTokens: number;
}): boolean => {
  const { thinking } = request;

  if (!isObject(thinking)) {
    return false;
  }

  const budget = thinking.budget_tokens;

  if (typeof budget !== 'number' || budget < maxTokens) {
    return false;
  }

  thinking.budget_tokens = Math.max(
    maxTokens - THINKING_HEADROOM_TOKENS,
    MIN_THINKING_BUDGET_TOKENS,
  );

  return true;
};

// The policy for a metered call. A body that is not a message request naming a model and a
// max_tokens is refused: its cost could not be bounded, and the fence must not depend on the
// upstream rejecting it. A model the proxy cannot price is refused, because its cost could not be
// counted. The call's output is capped to what the remaining allowance can pay for at the model's
// dearest rate, so a call cannot overshoot by its whole output; its prompt is not bounded here.
export const applyBodyPolicy = ({
  body,
  remaining,
}: {
  body: Buffer;
  remaining: number;
}): BodyPolicy => {
  const request = parseObject({ body });

  if (request === null || typeof request.model !== 'string') {
    return { kind: 'refuse', reason: 'unreadable_request' };
  }

  const outputPricePerToken = maxOutputPricePerToken({ model: request.model });

  if (outputPricePerToken === null) {
    return { kind: 'refuse', reason: 'unpriced_model' };
  }

  const { max_tokens: askedTokens } = request;

  if (typeof askedTokens !== 'number') {
    return { kind: 'refuse', reason: 'unreadable_request' };
  }

  const affordableTokens = Math.floor(remaining / outputPricePerToken);

  if (affordableTokens < Math.min(askedTokens, MIN_AFFORDABLE_OUTPUT_TOKENS)) {
    return { kind: 'refuse', reason: 'allowance_spent' };
  }

  const maxTokens = Math.min(askedTokens, MAX_OUTPUT_TOKENS_PER_CALL, affordableTokens);
  const lowered = maxTokens !== askedTokens;

  if (lowered) {
    request.max_tokens = maxTokens;
  }

  const refitted = fitThinkingBudget({ request, maxTokens });

  return {
    kind: 'forward',
    body: lowered || refitted ? Buffer.from(JSON.stringify(request)) : body,
  };
};
