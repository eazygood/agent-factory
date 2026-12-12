import { describe, expect, it } from 'vitest';

import { parseStreamLine } from '../../src/adapters/claude-stream-parser.ts';
import { STEP_MESSAGE_MAX_LENGTH } from '../../src/entities/run-constants.ts';

const AGENT_OBSERVED = { source: 'agent_observed' };

const toolUse = ({ name, input }: { name: string; input?: unknown }) => ({
  type: 'tool_use',
  id: 'toolu_1',
  name,
  ...(input === undefined ? {} : { input }),
});

const assistantLine = ({ blocks }: { blocks: unknown[] }) =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: blocks } });

const parse = ({ name, input }: { name: string; input?: unknown }) =>
  parseStreamLine({ line: assistantLine({ blocks: [toolUse({ name, input })] }) });

describe('parseStreamLine tool uses', () => {
  it.each([
    {
      name: 'Read',
      input: { file_path: 'src/a.ts' },
      type: 'file_inspected',
      message: 'Read src/a.ts',
    },
    {
      name: 'Glob',
      input: { pattern: '**/*.ts' },
      type: 'file_inspected',
      message: 'Glob **/*.ts',
    },
    {
      name: 'Grep',
      input: { pattern: 'mapLimit' },
      type: 'file_inspected',
      message: 'Grep mapLimit',
    },
    {
      name: 'Edit',
      input: { file_path: 'src/a.ts' },
      type: 'edit_prepared',
      message: 'Edit src/a.ts',
    },
    {
      name: 'Write',
      input: { file_path: 'src/b.ts' },
      type: 'edit_prepared',
      message: 'Write src/b.ts',
    },
  ])('maps $name to $type', ({ name, input, type, message }) => {
    expect(parse({ name, input })).toEqual({ type, message, payload: AGENT_OBSERVED });
  });

  it('returns a fresh payload object on every call', () => {
    const first = parse({ name: 'Read', input: { file_path: 'a' } });
    const second = parse({ name: 'Read', input: { file_path: 'a' } });

    expect(first?.payload).not.toBe(second?.payload);
  });

  it('reads file_path, then path, then pattern for Read, Edit and Write', () => {
    expect(parse({ name: 'Read', input: { path: 'p', pattern: 'q' } })?.message).toBe('Read p');
    expect(parse({ name: 'Edit', input: { pattern: 'q' } })?.message).toBe('Edit q');
    expect(
      parse({ name: 'Write', input: { file_path: 'f', path: 'p', pattern: 'q' } })?.message,
    ).toBe('Write f');
  });

  it('prefers the pattern for Glob and Grep and keeps the path out of the message', () => {
    expect(parse({ name: 'Grep', input: { pattern: 'foo', path: 'src' } })?.message).toBe(
      'Grep foo',
    );
    expect(parse({ name: 'Glob', input: { path: 'src' } })?.message).toBe('Glob src');
  });

  it('flattens whitespace runs, including newlines, into single spaces and trims', () => {
    const step = parse({ name: 'Grep', input: { pattern: '  a\n\n b\t\tc \r\n' } });

    expect(step?.message).toBe('Grep a b c');
  });

  // Postgres text and jsonb refuse NUL, so one would fail the step insert and end the run.
  it('turns control characters into spaces, NUL included', () => {
    const step = parse({ name: 'Read', input: { file_path: 'a\u0000b\u0007c\u0000' } });

    expect(step?.message).toBe('Read a b c');
  });

  it('turns a 2,000-character path with newlines into one line of 500 characters', () => {
    const path = `${'dir/\n'.repeat(400)}`;
    const step = parse({ name: 'Read', input: { file_path: path } });

    expect(path).toHaveLength(2_000);
    expect(step?.message).toHaveLength(STEP_MESSAGE_MAX_LENGTH);
    expect(step?.message).not.toMatch(/[\r\n]/);
    expect(step?.message.startsWith('Read dir/ dir/')).toBe(true);
  });

  it('cuts a multi-megabyte path without trouble', () => {
    const step = parse({ name: 'Edit', input: { file_path: 'x'.repeat(5_000_000) } });

    expect(step?.message).toHaveLength(STEP_MESSAGE_MAX_LENGTH);
  });

  it('returns the first recognised tool use of a message that holds several', () => {
    const line = assistantLine({
      blocks: [
        { type: 'text', text: 'Looking around' },
        toolUse({ name: 'Bash', input: { command: 'ls' } }),
        toolUse({ name: 'Read', input: { file_path: 'first.ts' } }),
        toolUse({ name: 'Edit', input: { file_path: 'second.ts' } }),
      ],
    });

    expect(parseStreamLine({ line })?.message).toBe('Read first.ts');
  });
});

describe('parseStreamLine ignored output', () => {
  it('ignores Bash and unknown tools', () => {
    expect(parse({ name: 'Bash', input: { command: 'rm -rf /' } })).toBeNull();
    expect(parse({ name: 'WebFetch', input: { url: 'https://example.com' } })).toBeNull();
    expect(parse({ name: 'read', input: { file_path: 'a' } })).toBeNull();
  });

  it('ignores events that are not assistant messages', () => {
    const toolUseBlock = toolUse({ name: 'Read', input: { file_path: 'a' } });
    const user = { type: 'user', message: { content: [toolUseBlock] } };
    const system = { type: 'system', subtype: 'init', message: { content: [toolUseBlock] } };
    const result = { type: 'result', subtype: 'success', result: 'Read a' };

    for (const event of [user, system, result]) {
      expect(parseStreamLine({ line: JSON.stringify(event) })).toBeNull();
    }
  });

  it('ignores a tool use that has no usable path or pattern', () => {
    expect(parse({ name: 'Read' })).toBeNull();
    expect(parse({ name: 'Read', input: null })).toBeNull();
    expect(parse({ name: 'Read', input: {} })).toBeNull();
    expect(parse({ name: 'Read', input: { file_path: '' } })).toBeNull();
    expect(parse({ name: 'Read', input: { file_path: ' \n\t ' } })).toBeNull();
  });

  it('ignores paths that are not strings', () => {
    for (const file_path of [123, true, {}, [], ['a.ts'], null]) {
      expect(parse({ name: 'Read', input: { file_path } })).toBeNull();
    }
  });

  it('falls through to a later field when an earlier one is not a string', () => {
    expect(parse({ name: 'Read', input: { file_path: 7, path: 'p' } })?.message).toBe('Read p');
  });
});
