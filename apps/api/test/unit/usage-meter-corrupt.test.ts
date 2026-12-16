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

const OPUS = 'claude-opus-5-5';
const BEYOND_SAFE_INTEGER = Number.MAX_SAFE_INTEGER + 2;

const GOOD_USAGE = {
  input_tokens: 10,
  output_tokens: 20,
  cache_creation_input_tokens: 30,
  cache_read_input_tokens: 40,
};

const CORRUPT_FIELDS = [
  { field: 'output_tokens', value: -1, shape: 'negative' },
  { field: 'input_tokens', value: 1.5, shape: 'fractional' },
  { field: 'cache_read_input_tokens', value: '40', shape: 'string' },
  { field: 'cache_creation_input_tokens', value: { total: 30 }, shape: 'object' },
  { field: 'output_tokens', value: true, shape: 'boolean' },
  { field: 'output_tokens', value: [20], shape: 'array' },
  { field: 'input_tokens', value: BEYOND_SAFE_INTEGER, shape: 'beyond the safe integers' },
];

const SPLIT_FIELDS = ['ephemeral_5m_input_tokens', 'ephemeral_1h_input_tokens'];

describe('createUsageMeter corrupt numbers', () => {
  it.each(CORRUPT_FIELDS)(
    '$field as $shape in a message_delta makes the call unreadable',
    ({ field, value }) => {
      const text = stream({
        events: [
          startEvent({ model: OPUS, usage: GOOD_USAGE }),
          deltaEvent({ usage: { ...GOOD_USAGE, [field]: value } }),
        ],
      });

      expect(sseOf({ text })).toBeNull();
    },
  );

  it.each(CORRUPT_FIELDS)(
    '$field as $shape in message_start makes the call unreadable even if the delta is good',
    ({ field, value }) => {
      const text = stream({
        events: [
          startEvent({ model: OPUS, usage: { ...GOOD_USAGE, [field]: value } }),
          deltaEvent({ usage: GOOD_USAGE }),
        ],
      });

      expect(sseOf({ text })).toBeNull();
    },
  );

  it.each(CORRUPT_FIELDS)(
    '$field as $shape in a JSON body makes the call unreadable',
    ({ field, value }) => {
      const text = jsonBody({ model: OPUS, usage: { ...GOOD_USAGE, [field]: value } });

      expect(jsonOf({ text })).toBeNull();
    },
  );

  it.each(SPLIT_FIELDS)(
    'a negative %s in the cache write split makes the call unreadable',
    (key) => {
      const split = { ephemeral_5m_input_tokens: 5, ephemeral_1h_input_tokens: 5, [key]: -5 };
      const usage = { ...GOOD_USAGE, cache_creation: split };

      expect(jsonOf({ text: jsonBody({ model: OPUS, usage }) })).toBeNull();
      expect(sseOf({ text: stream({ events: [startEvent({ model: OPUS, usage })] }) })).toBeNull();
    },
  );

  it('a cache write split that is not an object makes the call unreadable', () => {
    const usage = { ...GOOD_USAGE, cache_creation: '30' };

    expect(jsonOf({ text: jsonBody({ model: OPUS, usage }) })).toBeNull();
  });

  it('an unrepresentable number such as 1e999 makes the call unreadable', () => {
    const text = 'data: {"type":"message_delta","usage":{"output_tokens":1e999}}\n\n';
    const json = '{"model":"claude-opus-5-5","usage":{"output_tokens":1e999}}';

    expect(
      sseOf({ text: stream({ events: [startEvent({ model: OPUS, usage: GOOD_USAGE })] }) + text }),
    ).toBeNull();
    expect(jsonOf({ text: json })).toBeNull();
  });

  it('a corrupt number is not rescued by a later error event or a cut-off stream', () => {
    const text =
      stream({
        events: [startEvent({ model: OPUS, usage: { ...GOOD_USAGE, output_tokens: -3 } })],
      }) + 'data: {"type":"error","error":{"type":"api_error"}}\n\ndata: {"type":"message_de';

    expect(sseOf({ text })).toBeNull();
  });
});

describe('createUsageMeter null and absent numbers', () => {
  it('a null field in a JSON body counts as 0', () => {
    const usage = {
      input_tokens: null,
      output_tokens: 8,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      cache_creation: null,
    };

    expect(jsonOf({ text: jsonBody({ model: OPUS, usage }) })).toEqual(
      callOf({ model: OPUS, outputTokens: 8 }),
    );
  });

  it("a null field in message_delta keeps the start's value, and in message_start counts as 0", () => {
    const text = stream({
      events: [
        startEvent({ model: OPUS, usage: { ...GOOD_USAGE, cache_read_input_tokens: null } }),
        deltaEvent({
          usage: { input_tokens: null, output_tokens: null, cache_creation_input_tokens: null },
        }),
      ],
    });

    expect(sseOf({ text })).toEqual(
      callOf({
        model: OPUS,
        inputTokens: 10,
        outputTokens: 20,
        cacheWrite1hTokens: 30,
        cacheReadTokens: 0,
      }),
    );
  });

  it('a zero in the delta replaces a larger value in the start', () => {
    const text = stream({
      events: [
        startEvent({ model: OPUS, usage: GOOD_USAGE }),
        deltaEvent({ usage: { input_tokens: 0, cache_read_input_tokens: 0 } }),
      ],
    });

    expect(sseOf({ text })).toEqual(
      callOf({ model: OPUS, outputTokens: 20, cacheWrite1hTokens: 30 }),
    );
  });

  it.each([
    { name: 'an empty usage object', usage: {} },
    { name: 'a usage object of nulls', usage: { input_tokens: null, output_tokens: null } },
  ])('returns null for $name, since nothing was reported', ({ usage }) => {
    expect(jsonOf({ text: jsonBody({ model: OPUS, usage }) })).toBeNull();
    expect(sseOf({ text: stream({ events: [startEvent({ model: OPUS, usage })] }) })).toBeNull();
  });
});
