import type { CallUsage } from '../../entities/model-usage.ts';
import { createLineSplitter } from '../line-splitter.ts';

export const METER_MAX_JSON_BYTES = 1_048_576;

const SSE_DATA_PREFIX = 'data:';

type JsonObject = Record<string, unknown>;
type CountName = 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'write5m' | 'write1h';
type Counts = Partial<Record<CountName, number>>;
type Meter = { push: ({ chunk }: { chunk: Buffer }) => void; finish: () => CallUsage | null };

// `corrupt`: a field arrived that is not a count, which voids the call; a total must never be low.
type Reading = { model: string | null; counts: Counts; corrupt: boolean };

type Mode = { push: ({ chunk }: { chunk: Buffer }) => void; read: () => Reading };

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isAbsent = (value: unknown): boolean => value === undefined || value === null;

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// The body is upstream output: anything can arrive, and nothing here may throw on it.
const parseJson = ({ text }: { text: string }): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// Absent or null is "not set"; any other value must be a count, else the whole usage is unreadable.
const readUsage = ({ usage }: { usage: JsonObject }): Counts | null => {
  const split: unknown = usage.cache_creation ?? {};

  if (!isObject(split)) {
    return null;
  }

  const fields: [CountName, unknown][] = [
    ['input', usage.input_tokens],
    ['output', usage.output_tokens],
    ['cacheRead', usage.cache_read_input_tokens],
    ['cacheWrite', usage.cache_creation_input_tokens],
    ['write5m', split.ephemeral_5m_input_tokens],
    ['write1h', split.ephemeral_1h_input_tokens],
  ];
  const counts: Counts = {};

  for (const [name, value] of fields) {
    if (isAbsent(value)) {
      continue;
    }

    if (!isCount(value)) {
      return null;
    }

    counts[name] = value;
  }

  return counts;
};

// The start and the delta both replace field by field: Anthropic repeats the input and cache
// totals in the delta and sends `output_tokens` cumulatively, so nothing is ever added.
const absorbUsage = ({ reading, usage }: { reading: Reading; usage: unknown }): void => {
  if (isAbsent(usage)) {
    return;
  }

  const counts = isObject(usage) ? readUsage({ usage }) : null;

  if (counts === null) {
    reading.corrupt = true;
    return;
  }

  Object.assign(reading.counts, counts);
};

// A whole non-streamed JSON body has the shape of a `message_start`'s message.
const absorbEvent = ({ reading, event }: { reading: Reading; event: JsonObject }): void => {
  const message = event.type === 'message_start' && isObject(event.message) ? event.message : null;

  reading.model = typeof message?.model === 'string' ? message.model : reading.model;
  absorbUsage({ reading, usage: event.type === 'message_delta' ? event.usage : message?.usage });
};

// The 5m/1h split exists only in the start; a total above its sum is written at the dearer
// 1-hour rate, so a bare total with no split is all 1-hour.
const toCallUsage = ({ reading }: { reading: Reading }): CallUsage | null => {
  const { counts } = reading;

  if (reading.corrupt || Object.keys(counts).length === 0) {
    return null;
  }

  const write5m = counts.write5m ?? 0;
  const write1h = counts.write1h ?? 0;
  const unsplit = Math.max(0, (counts.cacheWrite ?? 0) - write5m - write1h);

  return {
    model: reading.model,
    inputTokens: counts.input ?? 0,
    outputTokens: counts.output ?? 0,
    cacheWrite5mTokens: write5m,
    cacheWrite1hTokens: write1h + unsplit,
    cacheReadTokens: counts.cacheRead ?? 0,
  };
};

const newReading = (): Reading => ({ model: null, counts: {}, corrupt: false });

const createSseMode = (): Mode => {
  const reading = newReading();
  const splitter = createLineSplitter({
    onLine: ({ line }) => {
      const event = line.startsWith(SSE_DATA_PREFIX)
        ? parseJson({ text: line.slice(SSE_DATA_PREFIX.length) })
        : undefined;

      if (isObject(event)) {
        absorbEvent({ reading, event });
      }
    },
  });

  return {
    push: ({ chunk }) => splitter.push({ chunk }),
    read: () => {
      splitter.flush();

      return reading;
    },
  };
};

// A JSON body is held whole to be parsed; past the cap it is dropped and the call is unmetered.
const createJsonMode = (): Mode => {
  const chunks: Buffer[] = [];
  let size = 0;

  return {
    push: ({ chunk }) => {
      size += chunk.length;

      if (size > METER_MAX_JSON_BYTES) {
        chunks.length = 0;
        return;
      }

      chunks.push(chunk);
    },
    read: () => {
      const reading = newReading();
      const message = parseJson({ text: Buffer.concat(chunks).toString() });

      if (isObject(message)) {
        absorbEvent({ reading, event: { type: 'message_start', message } });
      }

      chunks.length = 0;

      return reading;
    },
  };
};

const MODES = new Map<string, () => Mode>([
  ['text/event-stream', createSseMode],
  ['application/json', createJsonMode],
]);

const mediaTypeOf = ({ contentType }: { contentType: string | undefined }): string =>
  contentType?.split(';')[0]?.trim().toLowerCase() ?? '';

// One meter per upstream response, fed every body chunk the proxy forwards. A content type that
// is neither stream nor JSON is not buffered. Once finished the mode is dropped, so a later push
// is ignored and finish returns the same result again.
export const createUsageMeter = ({ contentType }: { contentType: string | undefined }): Meter => {
  let mode = MODES.get(mediaTypeOf({ contentType }))?.();
  let result: CallUsage | null = null;

  return {
    push: ({ chunk }) => mode?.push({ chunk }),
    finish: () => {
      if (mode !== undefined) {
        result = toCallUsage({ reading: mode.read() });
        mode = undefined;
      }

      return result;
    },
  };
};
