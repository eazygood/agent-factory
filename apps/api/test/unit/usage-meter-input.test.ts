import { describe, expect, it } from 'vitest';

import {
  createUsageMeter,
  METER_MAX_JSON_BYTES,
} from '../../src/adapters/model-proxy/usage-meter.ts';
import {
  CALL_1_STREAM,
  CALL_1_USAGE,
  callOf,
  deltaEvent,
  ERROR_FORBIDDEN,
  ERROR_NOT_FOUND,
  frame,
  JSON_TYPE,
  jsonBody,
  jsonOf,
  meterOf,
  OPUS_MODEL,
  SSE_TYPE,
  sseOf,
} from './usage-meter-fixtures.ts';

describe('createUsageMeter content types', () => {
  it('an Anthropic 404 and a 403 error JSON body return null', () => {
    expect(jsonOf({ text: ERROR_NOT_FOUND })).toBeNull();
    expect(jsonOf({ text: ERROR_FORBIDDEN })).toBeNull();
  });

  it.each([
    { contentType: 'text/event-stream; charset=utf-8' },
    { contentType: 'Text/Event-Stream' },
    { contentType: ' text/event-stream ;charset=UTF-8' },
  ])('reads SSE for the content type "$contentType"', ({ contentType }) => {
    expect(meterOf({ contentType, chunks: [CALL_1_STREAM] })).toEqual(CALL_1_USAGE);
  });

  it.each([
    { contentType: 'application/json; charset=utf-8' },
    { contentType: 'Application/JSON' },
  ])('reads JSON for the content type "$contentType"', ({ contentType }) => {
    const text = jsonBody({ model: OPUS_MODEL, usage: { output_tokens: 5 } });

    expect(meterOf({ contentType, chunks: [text] })).toEqual(
      callOf({ model: OPUS_MODEL, outputTokens: 5 }),
    );
  });

  it.each([
    { contentType: undefined },
    { contentType: '' },
    { contentType: 'text/plain' },
    { contentType: 'text/html; charset=utf-8' },
    { contentType: 'application/octet-stream' },
    { contentType: 'application/jsonp' },
  ])('returns null for the content type $contentType even for a good body', ({ contentType }) => {
    const text = jsonBody({ model: OPUS_MODEL, usage: { output_tokens: 5 } });

    expect(meterOf({ contentType, chunks: [CALL_1_STREAM, text] })).toBeNull();
  });

  it('returns the same result when finish is called twice and ignores pushes after it', () => {
    const meter = createUsageMeter({ contentType: SSE_TYPE });

    meter.push({ chunk: Buffer.from(CALL_1_STREAM) });
    const first = meter.finish();

    meter.push({
      chunk: Buffer.from(frame({ event: deltaEvent({ usage: { output_tokens: 9999 } }) })),
    });

    expect(first).toEqual(CALL_1_USAGE);
    expect(meter.finish()).toEqual(CALL_1_USAGE);
  });

  it('returns null twice for a meter that saw nothing', () => {
    const meter = createUsageMeter({ contentType: JSON_TYPE });

    expect(meter.finish()).toBeNull();
    expect(meter.finish()).toBeNull();
  });
});

describe('createUsageMeter JSON size cap', () => {
  const padded = ({ bytes }: { bytes: number }) => {
    const body = { model: OPUS_MODEL, usage: { output_tokens: 5 }, pad: '' };
    const room = bytes - Buffer.byteLength(JSON.stringify(body));

    return JSON.stringify({ ...body, pad: 'x'.repeat(room) });
  };

  it('names the cap one mebibyte', () => {
    expect(METER_MAX_JSON_BYTES).toBe(1_048_576);
  });

  it('reads a JSON body of exactly the cap, across chunks', () => {
    const text = padded({ bytes: METER_MAX_JSON_BYTES });
    const half = Math.floor(text.length / 2);

    expect(Buffer.byteLength(text)).toBe(METER_MAX_JSON_BYTES);
    expect(
      meterOf({ contentType: JSON_TYPE, chunks: [text.slice(0, half), text.slice(half)] }),
    ).toEqual(callOf({ model: OPUS_MODEL, outputTokens: 5 }));
  });

  it('ignores a JSON body above the size cap and returns null', () => {
    const text = padded({ bytes: METER_MAX_JSON_BYTES + 1 });
    const half = Math.floor(text.length / 2);

    expect(Buffer.byteLength(text)).toBe(METER_MAX_JSON_BYTES + 1);
    expect(
      meterOf({ contentType: JSON_TYPE, chunks: [text.slice(0, half), text.slice(half)] }),
    ).toBeNull();
  });
});

describe('createUsageMeter hostile input', () => {
  it.each([
    { name: 'a null', data: 'null' },
    { name: 'a number', data: '5' },
    { name: 'a string', data: '"message_start"' },
    { name: 'an array', data: '[{"type":"message_start"}]' },
    { name: 'a start whose message is null', data: '{"type":"message_start","message":null}' },
    {
      name: 'a start whose usage is a string',
      data: '{"type":"message_start","message":{"usage":"x"}}',
    },
    { name: 'a delta whose usage is an array', data: '{"type":"message_delta","usage":[1]}' },
    {
      name: 'a prototype key',
      data: '{"type":"message_delta","usage":{"__proto__":{"output_tokens":5}}}',
    },
  ])('never throws on $name in an event and returns null', ({ data }) => {
    expect(sseOf({ text: `data: ${data}\n\n` })).toBeNull();
  });
});
