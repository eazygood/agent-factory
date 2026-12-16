import { describe, expect, it } from 'vitest';

import {
  callOf,
  deltaEvent,
  jsonBody,
  jsonOf,
  sseOf,
  startEvent,
  stream,
} from './usage-meter-fixtures.ts';

const SONNET = 'claude-sonnet-5-5';

describe('createUsageMeter cache writes', () => {
  it('a cache write total larger than the 5m+1h split counts the remainder as 1-hour', () => {
    const text = stream({
      events: [
        startEvent({
          model: SONNET,
          usage: {
            cache_creation_input_tokens: 1000,
            cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 },
          },
        }),
        deltaEvent({ usage: { output_tokens: 4 } }),
      ],
    });

    expect(sseOf({ text })).toEqual({
      model: SONNET,
      inputTokens: 0,
      outputTokens: 4,
      cacheWrite5mTokens: 100,
      cacheWrite1hTokens: 900,
      cacheReadTokens: 0,
    });
  });

  it('counts a split with no total as written, and a total below the split as the split', () => {
    const split = { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 };
    const noTotal = stream({
      events: [startEvent({ model: SONNET, usage: { cache_creation: split } })],
    });
    const lowTotal = stream({
      events: [
        startEvent({
          model: SONNET,
          usage: { cache_creation_input_tokens: 50, cache_creation: split },
        }),
      ],
    });

    const expected = callOf({ cacheWrite5mTokens: 100, cacheWrite1hTokens: 200 });

    expect(sseOf({ text: noTotal })).toEqual(expected);
    expect(sseOf({ text: lowTotal })).toEqual(expected);
  });

  it('treats a bare cache_creation_input_tokens total as 1-hour writes', () => {
    const bare = stream({
      events: [startEvent({ model: SONNET, usage: { cache_creation_input_tokens: 300 } })],
    });
    const nullSplit = stream({
      events: [
        startEvent({
          model: SONNET,
          usage: { cache_creation_input_tokens: 300, cache_creation: null },
        }),
      ],
    });
    const json = jsonBody({ model: SONNET, usage: { cache_creation_input_tokens: 300 } });

    const expected = callOf({ cacheWrite1hTokens: 300 });

    expect(sseOf({ text: bare })).toEqual(expected);
    expect(sseOf({ text: nullSplit })).toEqual(expected);
    expect(jsonOf({ text: json })).toEqual(expected);
  });
});
