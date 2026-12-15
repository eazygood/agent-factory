import { createUsageMeter } from '../../src/adapters/model-proxy/usage-meter.ts';
import type { CallUsage } from '../../src/entities/model-usage.ts';

export const SSE_TYPE = 'text/event-stream';
export const JSON_TYPE = 'application/json';

type JsonObject = Record<string, unknown>;

export const frame = ({ event }: { event: JsonObject }): string =>
  `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;

export const startEvent = ({ model, usage }: { model: string; usage: JsonObject }): JsonObject => ({
  type: 'message_start',
  message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], usage },
});

export const deltaEvent = ({ usage }: { usage: JsonObject }): JsonObject => ({
  type: 'message_delta',
  delta: { stop_reason: 'end_turn', stop_sequence: null },
  usage,
});

export const stream = ({ events }: { events: JsonObject[] }): string =>
  events.map((event) => frame({ event })).join('');

export const jsonBody = ({ model, usage }: { model?: string; usage?: unknown }): string =>
  JSON.stringify({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    ...(model === undefined ? {} : { model }),
    content: [{ type: 'text', text: 'ok' }],
    stop_reason: 'end_turn',
    ...(usage === undefined ? {} : { usage }),
  });

export const ERROR_NOT_FOUND = JSON.stringify({
  type: 'error',
  error: { type: 'not_found_error', message: 'model: claude-nope' },
  request_id: 'req_1',
});

export const ERROR_FORBIDDEN = JSON.stringify({
  type: 'error',
  error: { type: 'permission_error', message: 'prohibited', error_type: 'permission_denied' },
  request_id: 'gen-1',
  metadata: { provider_name: null, previous_errors: [{ code: 403 }] },
});

export const callOf = (overrides: Partial<CallUsage> = {}): CallUsage => ({
  model: 'claude-sonnet-5-5',
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
  ...overrides,
});

export const meterOf = ({
  contentType,
  chunks,
}: {
  contentType: string | undefined;
  chunks: (string | Buffer)[];
}): CallUsage | null => {
  const meter = createUsageMeter({ contentType });

  for (const chunk of chunks) {
    meter.push({ chunk: typeof chunk === 'string' ? Buffer.from(chunk) : chunk });
  }

  return meter.finish();
};

export const sseOf = ({ text }: { text: string }): CallUsage | null =>
  meterOf({ contentType: SSE_TYPE, chunks: [text] });

export const jsonOf = ({ text }: { text: string }): CallUsage | null =>
  meterOf({ contentType: JSON_TYPE, chunks: [text] });

// Real usage objects from the spike captures (spec, Spike results B).
export const ANTHROPIC_CALL_1 = {
  start: {
    input_tokens: 2,
    cache_creation_input_tokens: 18740,
    cache_read_input_tokens: 0,
    cache_creation: { ephemeral_5m_input_tokens: 18740, ephemeral_1h_input_tokens: 0 },
    output_tokens: 16,
    service_tier: 'standard',
    inference_geo: 'global',
    speed: 'standard',
  },
  delta: {
    input_tokens: 2,
    cache_creation_input_tokens: 18740,
    cache_read_input_tokens: 0,
    output_tokens: 73,
    output_tokens_details: { thinking_tokens: 0 },
  },
};

export const OPUS_MODEL = 'claude-opus-5-5';

export const CALL_1_STREAM = stream({
  events: [
    startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start }),
    deltaEvent({ usage: ANTHROPIC_CALL_1.delta }),
  ],
});

export const CALL_1_USAGE = callOf({
  model: OPUS_MODEL,
  inputTokens: 2,
  outputTokens: 73,
  cacheWrite5mTokens: 18740,
});

export const ANTHROPIC_CALL_2 = {
  start: {
    input_tokens: 2,
    cache_creation_input_tokens: 133,
    cache_read_input_tokens: 18740,
    cache_creation: { ephemeral_5m_input_tokens: 133, ephemeral_1h_input_tokens: 0 },
    output_tokens: 12,
  },
  delta: {
    input_tokens: 2,
    cache_creation_input_tokens: 133,
    cache_read_input_tokens: 18740,
    output_tokens: 12,
    output_tokens_details: { thinking_tokens: 0 },
  },
};

export const DEEPSEEK_MODEL = 'deepseek/deepseek-v4.1-flash';

export const DEEPSEEK_TOOLS_START = {
  input_tokens: 0,
  output_tokens: 0,
  output_tokens_details: null,
  cache_creation_input_tokens: null,
  cache_read_input_tokens: null,
  cache_creation: null,
  inference_geo: null,
  server_tool_use: null,
  service_tier: null,
  speed: 'standard',
};

export const DEEPSEEK_TOOLS_DELTA = {
  input_tokens: 12833,
  output_tokens: 78,
  output_tokens_details: { thinking_tokens: 20 },
  cache_creation_input_tokens: null,
  cache_read_input_tokens: 0,
  cache_creation: null,
  server_tool_use: null,
  service_tier: null,
  speed: 'standard',
  cost: 0.00248897,
  is_byok: false,
  cost_details: {
    upstream_inference_cost: 0.00248897,
    upstream_inference_prompt_cost: 0.00243827,
    upstream_inference_completions_cost: 0.0000507,
  },
};

export const DEEPSEEK_IDENTITY_START = {
  input_tokens: 11743,
  output_tokens: 1,
  output_tokens_details: null,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 118,
  cache_creation: null,
  inference_geo: null,
  server_tool_use: null,
  service_tier: null,
  speed: 'standard',
};

export const DEEPSEEK_IDENTITY_DELTA = {
  input_tokens: 11743,
  output_tokens: 15,
  output_tokens_details: { thinking_tokens: 0 },
  cache_creation_input_tokens: null,
  cache_read_input_tokens: 118,
  cost: 0.001770804,
};
