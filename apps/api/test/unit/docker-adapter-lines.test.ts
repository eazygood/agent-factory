import { describe, expect, it } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import {
  CONTAINER_LINE_MAX_LENGTH,
  LINE_TRUNCATED_MARKER,
} from '../../src/adapters/line-splitter.ts';
import { containerInput } from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const OVERSIZE_EXTRA = 5_000;

const fake = useFakeDocker();

const linesFor = async ({
  output,
}: {
  output: { stream?: 'stdout' | 'stderr'; text: string; repeat?: number }[];
}) => {
  await fake.configure({ config: { output } });
  const { input, lines } = containerInput();

  await createRunContainer({ dockerBinary: fake.binary() })(input);

  return lines;
};

describe('createRunContainer lines', () => {
  it('joins a line that arrives in several chunks and keeps the stream of each line', async () => {
    const lines = await linesFor({
      output: [
        { text: 'hel' },
        { stream: 'stderr', text: 'warn' },
        { text: 'lo\nwor' },
        { stream: 'stderr', text: 'ing\n' },
        { text: 'ld\n' },
      ],
    });

    expect(lines).toEqual([
      { stream: 'stdout', line: 'hello' },
      { stream: 'stderr', line: 'warning' },
      { stream: 'stdout', line: 'world' },
    ]);
  });

  it('handles CRLF endings and delivers a final line that has no newline', async () => {
    const lines = await linesFor({ output: [{ text: 'one\r\ntwo\r\nlast' }] });

    expect(lines).toEqual([
      { stream: 'stdout', line: 'one' },
      { stream: 'stdout', line: 'two' },
      { stream: 'stdout', line: 'last' },
    ]);
  });

  it('delivers a blank line and no phantom line after the last newline', async () => {
    const lines = await linesFor({ output: [{ text: 'a\n\nb\n' }] });

    expect(lines.map(({ line }) => line)).toEqual(['a', '', 'b']);
  });

  it('keeps a multi-byte character that is split across chunks', async () => {
    const lines = await linesFor({
      output: [{ text: 'caf' }, { text: 'é ✓\n' }],
    });

    expect(lines).toEqual([{ stream: 'stdout', line: 'café ✓' }]);
  });

  it('cuts an oversize line, drops the rest of it and keeps the lines after it', async () => {
    const lines = await linesFor({
      output: [
        { text: 'a', repeat: CONTAINER_LINE_MAX_LENGTH + OVERSIZE_EXTRA },
        { text: 'b', repeat: OVERSIZE_EXTRA },
        { text: '\nnext\n' },
      ],
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]?.line).toBe(`${'a'.repeat(CONTAINER_LINE_MAX_LENGTH)}${LINE_TRUNCATED_MARKER}`);
    expect(lines[1]).toEqual({ stream: 'stdout', line: 'next' });
  });

  it('cuts an oversize final line that has no newline', async () => {
    const lines = await linesFor({
      output: [{ stream: 'stderr', text: 'z', repeat: CONTAINER_LINE_MAX_LENGTH + 1 }],
    });

    expect(lines).toEqual([
      {
        stream: 'stderr',
        line: `${'z'.repeat(CONTAINER_LINE_MAX_LENGTH)}${LINE_TRUNCATED_MARKER}`,
      },
    ]);
  });
});
