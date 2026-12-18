import { hasPrice } from '../../entities/model-prices.ts';
import {
  MAX_OUTPUT_TOKENS_PER_CALL,
  MIN_THINKING_BUDGET_TOKENS,
  THINKING_HEADROOM_TOKENS,
} from './proxy-constants.ts';

type JsonObject = Record<string, unknown>;

export type BodyPolicy =
  { kind: 'forward'; body: Buffer } | { kind: 'refuse'; reason: 'unpriced_model' };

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

// The policy for a metered call: a model the proxy cannot price is refused, because its cost could
// not be counted against the allowance, and one call may not ask for more output than the cap.
// What the upstream rejects on its own (a body that is not a message request) is forwarded
// unchanged, since the rejection costs nothing.
export const applyBodyPolicy = ({ body }: { body: Buffer }): BodyPolicy => {
  const request = parseObject({ body });

  if (request === null || typeof request.model !== 'string') {
    return { kind: 'forward', body };
  }

  if (!hasPrice({ model: request.model })) {
    return { kind: 'refuse', reason: 'unpriced_model' };
  }

  const { max_tokens: askedTokens } = request;

  if (typeof askedTokens !== 'number') {
    return { kind: 'forward', body };
  }

  const maxTokens = Math.min(askedTokens, MAX_OUTPUT_TOKENS_PER_CALL);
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
