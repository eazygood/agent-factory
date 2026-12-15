import { describe, expect, it } from 'vitest';

import {
  ANTHROPIC_CALL_1,
  CALL_1_STREAM,
  CALL_1_USAGE,
  deltaEvent,
  frame,
  JSON_TYPE,
  jsonBody,
  meterOf,
  OPUS_MODEL,
  SSE_TYPE,
  sseOf,
  startEvent,
} from './usage-meter-fixtures.ts';

const SPLIT_AT_COUNT = 3;

describe('createUsageMeter framing', () => {
  it('handles an event split across three chunks, mid-line and mid-JSON', () => {
    const midJson = CALL_1_STREAM.indexOf('"usage"') + 3;
    const midLine = CALL_1_STREAM.indexOf('data:', CALL_1_STREAM.indexOf('message_delta')) + 2;
    const chunks = [
      CALL_1_STREAM.slice(0, midJson),
      CALL_1_STREAM.slice(midJson, midLine),
      CALL_1_STREAM.slice(midLine),
    ];

    expect(chunks).toHaveLength(SPLIT_AT_COUNT);
    expect(meterOf({ contentType: SSE_TYPE, chunks })).toEqual(CALL_1_USAGE);
  });

  it('gives the same answer one byte at a time', () => {
    const chunks = [...Buffer.from(CALL_1_STREAM)].map((byte) => Buffer.from([byte]));

    expect(meterOf({ contentType: SSE_TYPE, chunks })).toEqual(CALL_1_USAGE);
  });

  it('keeps a multibyte character split across chunks from breaking the line', () => {
    const event = startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start });
    const text = frame({ event: { ...event, note: 'héllo €' } });
    const bytes = Buffer.from(
      text + frame({ event: deltaEvent({ usage: ANTHROPIC_CALL_1.delta }) }),
    );
    const inside = bytes.indexOf(0xe2) + 1;

    const result = meterOf({
      contentType: SSE_TYPE,
      chunks: [bytes.subarray(0, inside), bytes.subarray(inside)],
    });

    expect(result).toEqual(CALL_1_USAGE);
  });

  it('reads CRLF framing and ignores event lines, comments, [DONE] and garbage', () => {
    const text = [
      ': keep-alive',
      'event: message_start',
      `data: ${JSON.stringify(startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start }))}`,
      '',
      'not an sse line',
      'data: {"type":"message_delta","usage":',
      `data:${JSON.stringify(deltaEvent({ usage: ANTHROPIC_CALL_1.delta }))}`,
      'retry: 1000',
      'data: [DONE]',
      '',
    ].join('\r\n');

    expect(sseOf({ text })).toEqual(CALL_1_USAGE);
  });

  it('reads a final data line that has no trailing newline', () => {
    const text = CALL_1_STREAM.trimEnd();

    expect(sseOf({ text })).toEqual(CALL_1_USAGE);
  });

  it.each([
    {
      name: 'the stream is cut off after message_start',
      text: frame({ event: startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start }) }),
    },
    {
      name: 'the stream is cut off in the middle of message_delta',
      text:
        frame({ event: startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start }) }) +
        'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tok',
    },
    {
      name: 'an error event follows message_start',
      text:
        frame({ event: startEvent({ model: OPUS_MODEL, usage: ANTHROPIC_CALL_1.start }) }) +
        frame({ event: { type: 'error', error: { type: 'overloaded_error', message: 'x' } } }),
    },
  ])('counts what was reported when $name', ({ text }) => {
    expect(sseOf({ text })).toEqual({ ...CALL_1_USAGE, outputTokens: 16 });
  });

  it('returns null for garbage, an empty body, or an error event only', () => {
    const errorOnly = frame({
      event: { type: 'error', error: { type: 'api_error', message: 'x' } },
    });

    expect(sseOf({ text: 'hello\nworld\n' })).toBeNull();
    expect(sseOf({ text: '' })).toBeNull();
    expect(sseOf({ text: errorOnly })).toBeNull();
  });

  it.each([
    {
      name: 'a start without usage',
      contentType: SSE_TYPE,
      text: frame({ event: { type: 'message_start', message: { model: OPUS_MODEL } } }),
    },
    { name: 'pings only', contentType: SSE_TYPE, text: frame({ event: { type: 'ping' } }) },
    { name: 'garbage JSON', contentType: JSON_TYPE, text: '<html>bad gateway</html>' },
    { name: 'an empty JSON body', contentType: JSON_TYPE, text: '' },
    { name: 'a JSON array', contentType: JSON_TYPE, text: '[]' },
    {
      name: 'a JSON body without usage',
      contentType: JSON_TYPE,
      text: jsonBody({ model: OPUS_MODEL }),
    },
  ])('returns null for $name', ({ contentType, text }) => {
    expect(meterOf({ contentType, chunks: [text] })).toBeNull();
  });
});
