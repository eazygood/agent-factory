import { describe, expect, it } from 'vitest';

import {
  GATE_READY_LINE,
  isPlainDnsName,
  parseRefusalLine,
  refusalLine,
} from '../../src/entities/gate-protocol.ts';

const MAX_NAME_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;
const label = ({ length }: { length: number }): string => 'a'.repeat(length);
const nameOfLength = ({ length }: { length: number }): string => {
  const full = label({ length: MAX_LABEL_LENGTH });
  const tail = length - 3 * (MAX_LABEL_LENGTH + 1);
  return `${full}.${full}.${full}.${label({ length: tail })}`;
};

describe('isPlainDnsName', () => {
  it.each([
    'registry.npmjs.org',
    'localhost',
    'a-b.example.com',
    'xn--bcher-kva.example',
    'a1.b2.c3',
    nameOfLength({ length: MAX_NAME_LENGTH }),
  ])('accepts %s', (name) => {
    expect(isPlainDnsName({ name })).toBe(true);
  });

  it.each([
    '',
    'Registry.npmjs.org',
    'registry.npmjs.org.',
    'a..b',
    '.a.com',
    '-a.com',
    'a-.com',
    'a b',
    'a\n.com',
    'a.com\n',
    'a_b.com',
    'a.com:443',
    'a.com/path',
    '*.a.com',
    'https://a.com',
    'bücher.example',
    '1.1.1.1',
    '127.1',
    '0x7f.0.0.1',
    '::1',
    '[::1]',
    `${label({ length: MAX_LABEL_LENGTH + 1 })}.com`,
    nameOfLength({ length: MAX_NAME_LENGTH + 1 }),
  ])('refuses %j', (name) => {
    expect(isPlainDnsName({ name })).toBe(false);
  });
});

describe('refusal lines', () => {
  it('round-trips a valid host', () => {
    expect(parseRefusalLine({ line: refusalLine({ host: 'example.com' }) })).toBe('example.com');
  });

  it.each([
    'GATE_REFUSED a b',
    'GATE_REFUSED ',
    'GATE_REFUSED',
    ` GATE_REFUSED a.com`,
    'GATE_REFUSED a.com\r',
    'GATE_REFUSED a.com\u0007',
    'GATE_REFUSED ../etc/passwd',
    'GATE_REFUSED A.com',
    `GATE_REFUSED ${label({ length: 300 })}`,
    GATE_READY_LINE,
    'something else entirely',
  ])('drops %j', (line) => {
    expect(parseRefusalLine({ line })).toBeNull();
  });
});
