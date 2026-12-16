import { describe, expect, it } from 'vitest';

import { callOf, jsonBody, jsonOf, sseOf, startEvent, stream } from './usage-meter-fixtures.ts';

const OPUS = 'claude-opus-5-5';

describe('createUsageMeter JSON bodies and model ids', () => {
  it('returns the model exactly as the upstream sent it', () => {
    const slug = 'anthropic/claude-opus-5.5-20261007';
    const text = stream({ events: [startEvent({ model: slug, usage: { output_tokens: 1 } })] });

    expect(sseOf({ text })).toEqual(callOf({ model: slug, outputTokens: 1 }));
  });

  it('reads a non-streamed JSON response', () => {
    const text = jsonBody({
      model: OPUS,
      usage: {
        input_tokens: 21,
        output_tokens: 99,
        cache_creation_input_tokens: 40,
        cache_read_input_tokens: 1234,
        cache_creation: { ephemeral_5m_input_tokens: 25, ephemeral_1h_input_tokens: 10 },
        iterations: [{ type: 'message', input_tokens: 777 }],
        service_tier: 'standard',
      },
    });

    expect(jsonOf({ text })).toEqual({
      model: OPUS,
      inputTokens: 21,
      outputTokens: 99,
      cacheWrite5mTokens: 25,
      cacheWrite1hTokens: 15,
      cacheReadTokens: 1234,
    });
  });

  it('gives a null model when the upstream sent none or not a string', () => {
    const noModel = jsonBody({ usage: { output_tokens: 3 } });
    const badModel = JSON.stringify({ model: 5, usage: { output_tokens: 3 } });

    expect(jsonOf({ text: noModel })).toEqual(callOf({ model: null, outputTokens: 3 }));
    expect(jsonOf({ text: badModel })).toEqual(callOf({ model: null, outputTokens: 3 }));
  });
});
