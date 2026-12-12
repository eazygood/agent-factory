import { describe, expect, it } from 'vitest';

import { isMaxTurnsResult, parseStreamLine } from '../../src/adapters/claude-stream-parser.ts';
import { STEP_MESSAGE_MAX_LENGTH } from '../../src/entities/run-constants.ts';

describe('parseStreamLine never throws', () => {
  const HOSTILE_LINES = [
    '',
    ' ',
    'not json',
    '{',
    '{"type":"assistant"',
    'null',
    'true',
    '42',
    '"assistant"',
    '[]',
    '[1,2,3]',
    '[{"type":"assistant"}]',
    '{}',
    '{"type":"assistant"}',
    '{"type":"assistant","message":null}',
    '{"type":"assistant","message":"text"}',
    '{"type":"assistant","message":[]}',
    '{"type":"assistant","message":{}}',
    '{"type":"assistant","message":{"content":null}}',
    '{"type":"assistant","message":{"content":"Read"}}',
    '{"type":"assistant","message":{"content":{"type":"tool_use","name":"Read"}}}',
    '{"type":"assistant","message":{"content":[null,1,"x",[],true]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use"}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":7,"input":{}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":"a"}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":[]}]}}',
    '{"__proto__":{"type":"assistant"},"type":"assistant","message":{"content":[{"name":"Read"}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"__proto__","input":{}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"toString","input":{}}]}}',
    '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"constructor","input":{"file_path":"a"}}]}}',
    '\u0000\u0001\ud800',
    `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"\\ud800"}}]}}`,
    '['.repeat(500_000),
    `${'{"a":'.repeat(100_000)}1${'}'.repeat(100_000)}`,
    'x'.repeat(2_000_000),
  ];

  it.each(HOSTILE_LINES.map((line) => ({ label: line.slice(0, 60), line })))(
    'survives $label',
    ({ line }) => {
      const step = parseStreamLine({ line });

      expect(step === null || step.message.length <= STEP_MESSAGE_MAX_LENGTH).toBe(true);
    },
  );

  it('survives a line that is not a string at all', () => {
    const notStrings: unknown[] = [undefined, null, 5, {}, []];

    for (const line of notStrings) {
      expect(parseStreamLine({ line: line as string })).toBeNull();
    }
  });

  it('survives randomly shaped JSON', () => {
    const KEYS = ['type', 'message', 'content', 'name', 'input', 'file_path', 'path', 'pattern'];
    const LEAVES = ['assistant', 'tool_use', 'Read', 'Glob', 'Edit', 'x', '', 7, null, true];
    const CASES = 3_000;
    const MAX_DEPTH = 5;
    let seed = 12_345;
    const next = ({ below }: { below: number }) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return seed % below;
    };
    const make = ({ depth }: { depth: number }): unknown => {
      const kind = next({ below: depth >= MAX_DEPTH ? 1 : 4 });

      if (kind === 0) {
        return LEAVES[next({ below: LEAVES.length })];
      }

      if (kind === 1) {
        return Array.from({ length: next({ below: 4 }) }, () => make({ depth: depth + 1 }));
      }

      return Object.fromEntries(
        Array.from({ length: next({ below: 5 }) }, () => [
          KEYS[next({ below: KEYS.length })],
          make({ depth: depth + 1 }),
        ]),
      );
    };

    for (let i = 0; i < CASES; i += 1) {
      const step = parseStreamLine({ line: JSON.stringify(make({ depth: 0 })) });

      expect(step === null || step.message.length <= STEP_MESSAGE_MAX_LENGTH).toBe(true);
    }
  });
});

describe('isMaxTurnsResult', () => {
  const resultLine = ({ subtype }: { subtype: unknown }) =>
    JSON.stringify({ type: 'result', subtype, is_error: true });

  it('is true for a result event with subtype error_max_turns', () => {
    expect(isMaxTurnsResult({ line: resultLine({ subtype: 'error_max_turns' }) })).toBe(true);
  });

  it('is false for other subtypes, other event types and anything malformed', () => {
    const others = [
      resultLine({ subtype: 'success' }),
      resultLine({ subtype: 'error_during_execution' }),
      resultLine({ subtype: ['error_max_turns'] }),
      JSON.stringify({ type: 'assistant', subtype: 'error_max_turns' }),
      JSON.stringify({ type: 'system', message: 'error_max_turns' }),
      'error_max_turns',
      'null',
      '[]',
      '{',
      '',
    ];

    for (const line of others) {
      expect(isMaxTurnsResult({ line })).toBe(false);
    }
  });

  it('survives a line that is not a string', () => {
    expect(isMaxTurnsResult({ line: undefined as unknown as string })).toBe(false);
  });
});
