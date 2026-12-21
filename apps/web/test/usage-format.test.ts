import { CurrencySchema } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { formatTokens, formatMoney } from '../src/shared/usage-format.ts';

describe('formatTokens', () => {
  it.each([
    [0, '0'],
    [950, '950'],
    [999, '999'],
    [1_000, '1K'],
    [1_499, '1K'],
    [1_500, '2K'],
    [48_213, '48K'],
    [999_499, '999K'],
    [1_000_000, '1M'],
    [1_234_567, '1.2M'],
    [12_345_678, '12.3M'],
  ])('%i tokens read %s', (tokens, text) => {
    expect(formatTokens({ tokens })).toBe(text);
  });

  // 999_500 rounds to 1000K, which must read as 1M and never as 1000K.
  it.each([
    [999_500, '1M'],
    [999_999, '1M'],
    [9_999_950, '10M'],
  ])('%i tokens promote to the next unit and read %s', (tokens, text) => {
    expect(formatTokens({ tokens })).toBe(text);
  });
});

describe('formatMoney', () => {
  const dollars = (amount: number) => formatMoney({ amount, currency: 'USD' });

  it.each([
    [1.3449, '$1.34'],
    [12, '$12.00'],
    [0.01, '$0.01'],
    [1234.5, '$1,234.50'],
    [0, '$0.00'],
  ])('%d dollars read %s', (amount, text) => {
    expect(dollars(amount)).toBe(text);
  });

  it.each([
    [0.0042, '$0.0042'],
    [0.009, '$0.0090'],
    [0.0001, '$0.0001'],
  ])('%d dollars, below one cent, read %s with four decimals', (amount, text) => {
    expect(dollars(amount)).toBe(text);
  });

  it('reads a cost that rounds to nothing as below $0.0001, never as $0.0000', () => {
    expect(dollars(0.00004)).toBe('<$0.0001');
  });

  it('formats every supported currency', () => {
    for (const currency of CurrencySchema.options) {
      expect(formatMoney({ amount: 1.5, currency })).toMatch(/1\.50/);
    }
  });
});
