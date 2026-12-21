import type { Currency } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { assertSameCurrency } from '../../src/entities/currency.ts';
import { PRICE_CURRENCY } from '../../src/entities/model-prices.ts';

const RUN_ID = 7;
const OTHER_CURRENCY = 'EUR' as Currency;

describe('PRICE_CURRENCY', () => {
  it('is the currency the price table is written in', () => {
    expect(PRICE_CURRENCY).toBe('USD');
  });
});

describe('assertSameCurrency', () => {
  it('passes when the run, its repository and the price table agree', () => {
    expect(() =>
      assertSameCurrency({
        runId: RUN_ID,
        currencies: { run: 'USD', repo: 'USD', price: 'USD' },
      }),
    ).not.toThrow();
  });

  it.each(['run', 'repo', 'price'] as const)(
    'throws when only the %s is in another currency, naming the run',
    (odd) => {
      const currencies = { run: 'USD', repo: 'USD', price: 'USD', [odd]: OTHER_CURRENCY } as {
        run: Currency;
        repo: Currency;
        price: Currency;
      };

      expect(() => assertSameCurrency({ runId: RUN_ID, currencies })).toThrow(
        `Run ${RUN_ID} mixes currencies`,
      );
    },
  );
});
