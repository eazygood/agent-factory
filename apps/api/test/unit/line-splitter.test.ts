import { describe, expect, it } from 'vitest';

import {
  CONTAINER_LINE_MAX_LENGTH,
  LINE_TRUNCATED_MARKER,
  createLineSplitter,
} from '../../src/adapters/line-splitter.ts';

const MAX = 10;

const split = ({
  chunks,
  maxLength = MAX,
}: {
  chunks: (string | Buffer)[];
  maxLength?: number;
}) => {
  const lines: string[] = [];
  const splitter = createLineSplitter({ maxLength, onLine: ({ line }) => lines.push(line) });

  for (const chunk of chunks) {
    splitter.push({ chunk: typeof chunk === 'string' ? Buffer.from(chunk) : chunk });
  }
  splitter.flush();

  return lines;
};

describe('createLineSplitter', () => {
  it('has a one mebibyte default cap', () => {
    expect(CONTAINER_LINE_MAX_LENGTH).toBe(1_048_576);
    expect(LINE_TRUNCATED_MARKER).toBe('…[line truncated]');
  });

  it('delivers each complete line of a chunk', () => {
    expect(split({ chunks: ['a\nb\nc\n'] })).toEqual(['a', 'b', 'c']);
  });

  it('joins a line split over any number of chunks', () => {
    expect(split({ chunks: ['a', 'b', 'c\nd', '', 'e\n'] })).toEqual(['abc', 'de']);
  });

  it('strips one carriage return before a newline, wherever the chunks break', () => {
    expect(split({ chunks: ['a\r\nb\r', '\nc\r\n'] })).toEqual(['a', 'b', 'c']);
  });

  it('keeps a carriage return that is not part of a line ending', () => {
    expect(split({ chunks: ['a\rb\n'] })).toEqual(['a\rb']);
  });

  it('delivers a last line that has no newline, on flush', () => {
    expect(split({ chunks: ['a\nlast'] })).toEqual(['a', 'last']);
  });

  it('delivers nothing on flush after a trailing newline or with no input', () => {
    expect(split({ chunks: ['a\n'] })).toEqual(['a']);
    expect(split({ chunks: [] })).toEqual([]);
    expect(split({ chunks: [''] })).toEqual([]);
  });

  it('keeps blank lines', () => {
    expect(split({ chunks: ['a\n\n\nb\n'] })).toEqual(['a', '', '', 'b']);
  });

  it('decodes a multi-byte character that is split between two chunks', () => {
    const bytes = Buffer.from('é✓\n');

    expect(
      split({ chunks: [bytes.subarray(0, 1), bytes.subarray(1, 3), bytes.subarray(3)] }),
    ).toEqual(['é✓']);
  });

  it('does not deliver the same line twice when flushed twice', () => {
    const lines: string[] = [];
    const splitter = createLineSplitter({ onLine: ({ line }) => lines.push(line) });

    splitter.push({ chunk: Buffer.from('tail') });
    splitter.flush();
    splitter.flush();

    expect(lines).toEqual(['tail']);
  });
});

describe('createLineSplitter caps', () => {
  it('leaves a line of exactly the cap alone', () => {
    expect(split({ chunks: [`${'a'.repeat(MAX)}\n`] })).toEqual(['a'.repeat(MAX)]);
  });

  it('leaves a line of exactly the cap alone when it ends in CRLF', () => {
    expect(split({ chunks: [`${'a'.repeat(MAX)}\r\n`] })).toEqual(['a'.repeat(MAX)]);
  });

  it('cuts a line one past the cap and appends the marker', () => {
    expect(split({ chunks: [`${'a'.repeat(MAX + 1)}\n`] })).toEqual([
      `${'a'.repeat(MAX)}${LINE_TRUNCATED_MARKER}`,
    ]);
  });

  it('discards the rest of a long line across chunks and resumes at the next newline', () => {
    const lines = split({
      chunks: ['a'.repeat(MAX + 3), 'b'.repeat(100), 'c'.repeat(100), '\nnext\n'],
    });

    expect(lines).toEqual([`${'a'.repeat(MAX)}${LINE_TRUNCATED_MARKER}`, 'next']);
  });

  it('cuts a long line that has no newline at the end of the stream', () => {
    expect(split({ chunks: ['a'.repeat(MAX * 5)] })).toEqual([
      `${'a'.repeat(MAX)}${LINE_TRUNCATED_MARKER}`,
    ]);
  });

  it('marks only the long line, not the ones around it', () => {
    expect(split({ chunks: [`ok\n${'x'.repeat(50)}\nok2\n`] })).toEqual([
      'ok',
      `${'x'.repeat(MAX)}${LINE_TRUNCATED_MARKER}`,
      'ok2',
    ]);
  });

  it('cuts a sixteen-megabyte line to the cap and delivers it once', () => {
    const hugeChunk = Buffer.alloc(8_000_000, 'a');
    const lines: string[] = [];
    const splitter = createLineSplitter({ onLine: ({ line }) => lines.push(line) });

    splitter.push({ chunk: hugeChunk });
    splitter.push({ chunk: hugeChunk });
    splitter.push({ chunk: Buffer.from('\n') });

    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(`${'a'.repeat(CONTAINER_LINE_MAX_LENGTH)}${LINE_TRUNCATED_MARKER}`);
  });
});
