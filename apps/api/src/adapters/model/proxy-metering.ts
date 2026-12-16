import type { IncomingHttpHeaders } from 'node:http';
import type { Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

import type { CallUsage } from '../../entities/model-usage.ts';
import { createUsageMeter } from './usage-meter.ts';

export type CallMeter = {
  push: (input: { chunk: Buffer }) => void;
  finish: () => Promise<CallUsage | null>;
};

type UsageMeter = ReturnType<typeof createUsageMeter>;

const DECODERS = new Map<string, () => Transform>([
  ['gzip', createGunzip],
  ['x-gzip', createGunzip],
  ['deflate', createInflate],
  ['br', createBrotliDecompress],
]);

// push runs inside a stream listener, where a throw is an uncaught exception that would take the
// worker down. A meter that throws costs the call its reading instead: one unknown call. Nothing
// is logged here, since the error text could quote what the meter was reading.
const guardMeter = ({ meter }: { meter: UsageMeter }): UsageMeter => {
  let failed = false;

  return {
    push: ({ chunk }) => {
      if (failed) {
        return;
      }

      try {
        meter.push({ chunk });
      } catch {
        failed = true;
      }
    },
    finish: () => {
      if (failed) {
        return null;
      }

      try {
        return meter.finish();
      } catch {
        return null;
      }
    },
  };
};

const UNREADABLE: CallMeter = {
  push: () => undefined,
  finish: () => Promise.resolve(null),
};

// The client still gets the original bytes; this decoded copy only feeds the meter.
const meterThrough = ({ meter, decoder }: { meter: UsageMeter; decoder: Transform }): CallMeter => {
  let failed = false;
  const ended = new Promise<void>((resolve) => {
    decoder.once('end', resolve);
    decoder.once('close', resolve);
  });

  decoder.on('data', (chunk: Buffer) => meter.push({ chunk }));
  decoder.on('error', () => {
    failed = true;
  });

  return {
    push: ({ chunk }) => {
      if (!failed && decoder.writable) {
        decoder.write(chunk);
      }
    },
    finish: async () => {
      decoder.end();
      await ended;

      return failed ? null : meter.finish();
    },
  };
};

// Upstream is asked for an identity body. An encoded one is metered when node can decode it;
// any other encoding is unreadable, never guessed at.
export const createCallMeter = ({ headers }: { headers: IncomingHttpHeaders }): CallMeter => {
  const meter = guardMeter({ meter: createUsageMeter({ contentType: headers['content-type'] }) });
  const encoding = headers['content-encoding']?.trim().toLowerCase() ?? '';

  if (encoding === '' || encoding === 'identity') {
    return {
      push: ({ chunk }) => meter.push({ chunk }),
      finish: () => Promise.resolve(meter.finish()),
    };
  }

  const createDecoder = DECODERS.get(encoding);

  return createDecoder === undefined
    ? UNREADABLE
    : meterThrough({ meter, decoder: createDecoder() });
};
