import { describe, expect, it } from 'vitest';

import {
  ANTHROPIC_CALL_1,
  ANTHROPIC_CALL_2,
  DEEPSEEK_IDENTITY_DELTA,
  DEEPSEEK_IDENTITY_START,
  DEEPSEEK_MODEL,
  DEEPSEEK_TOOLS_DELTA,
  DEEPSEEK_TOOLS_START,
  deltaEvent,
  sseOf,
  startEvent,
  stream,
} from './usage-meter-fixtures.ts';

const SONNET = 'claude-sonnet-5-5';
const OPUS = 'claude-opus-5-5';

describe('createUsageMeter usage rules', () => {
  it('reads model and usage from message_start and the last message_delta', () => {
    const text = stream({
      events: [
        startEvent({
          model: SONNET,
          usage: {
            input_tokens: 12,
            cache_creation_input_tokens: 2000,
            cache_read_input_tokens: 50000,
            cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 2000 },
            output_tokens: 1,
          },
        }),
        deltaEvent({ usage: { output_tokens: 120 } }),
        deltaEvent({ usage: { output_tokens: 340 } }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: SONNET,
      inputTokens: 12,
      outputTokens: 340,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 2000,
      cacheReadTokens: 50000,
    });
  });

  it('real Anthropic call 1: output 73 comes from message_delta (16 in the start), write5m 18740', () => {
    const text = stream({
      events: [
        startEvent({ model: OPUS, usage: ANTHROPIC_CALL_1.start }),
        deltaEvent({ usage: ANTHROPIC_CALL_1.delta }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: OPUS,
      inputTokens: 2,
      outputTokens: 73,
      cacheWrite5mTokens: 18740,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
  });

  it('real Anthropic call 2: reads 18740 from cache and writes 133', () => {
    const text = stream({
      events: [
        startEvent({ model: OPUS, usage: ANTHROPIC_CALL_2.start }),
        deltaEvent({ usage: ANTHROPIC_CALL_2.delta }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: OPUS,
      inputTokens: 2,
      outputTokens: 12,
      cacheWrite5mTokens: 133,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 18740,
    });
  });

  it('takes input and cache fields from message_delta when message_start is all zero or null (OpenRouter)', () => {
    const text = stream({
      events: [
        startEvent({ model: DEEPSEEK_MODEL, usage: DEEPSEEK_TOOLS_START }),
        deltaEvent({ usage: DEEPSEEK_TOOLS_DELTA }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: DEEPSEEK_MODEL,
      inputTokens: 12833,
      outputTokens: 78,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
  });

  it("keeps the start's values for a delta field that is null", () => {
    const text = stream({
      events: [
        startEvent({
          model: SONNET,
          usage: { input_tokens: 50, cache_read_input_tokens: 7, output_tokens: 3 },
        }),
        deltaEvent({
          usage: { input_tokens: null, cache_read_input_tokens: null, output_tokens: 9 },
        }),
        deltaEvent({ usage: { cache_creation_input_tokens: null } }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: SONNET,
      inputTokens: 50,
      outputTokens: 9,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 7,
    });
  });

  it('a populated OpenRouter start (input 11743, cache read 118, output 1) plus a delta repeating input gives input 11743', () => {
    const text = stream({
      events: [
        startEvent({ model: DEEPSEEK_MODEL, usage: DEEPSEEK_IDENTITY_START }),
        deltaEvent({ usage: DEEPSEEK_IDENTITY_DELTA }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: DEEPSEEK_MODEL,
      inputTokens: 11743,
      outputTokens: 15,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 118,
    });
  });

  it('ignores usage.iterations and the OpenRouter cost fields', () => {
    const iteration = {
      type: 'message',
      input_tokens: 999999,
      output_tokens: 999999,
      cache_read_input_tokens: 999999,
      cache_creation_input_tokens: 999999,
      cache_creation: { ephemeral_5m_input_tokens: 999999, ephemeral_1h_input_tokens: 0 },
    };
    const text = stream({
      events: [
        startEvent({ model: OPUS, usage: ANTHROPIC_CALL_1.start }),
        deltaEvent({
          usage: {
            ...ANTHROPIC_CALL_1.delta,
            iterations: [iteration],
            cost: 123.45,
            is_byok: false,
            cost_details: { upstream_inference_cost: 123.45 },
          },
        }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: OPUS,
      inputTokens: 2,
      outputTokens: 73,
      cacheWrite5mTokens: 18740,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
  });
});
