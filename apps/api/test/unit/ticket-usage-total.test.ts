import { describe, expect, it } from 'vitest';

import { toTicketUsageTotal } from '../../src/repositories/run-usage-repository.ts';

const ROW = {
  ticket_id: 4,
  input_total: '1200',
  output_total: '300',
  cache_write_total: '60',
  cache_read_total: '4000',
  cost_total: '0.008100',
  cost_unknown: false,
  currency: 'USD',
  currency_count: '1',
  at_least: false,
  live: false,
};

describe('toTicketUsageTotal', () => {
  it("adds the runs' tokens and keeps their cost and currency", () => {
    expect(toTicketUsageTotal({ row: ROW })).toEqual({
      ticketId: 4,
      totalTokens: 5_560,
      inputTokens: 1_200,
      outputTokens: 300,
      cacheWriteTokens: 60,
      cacheReadTokens: 4_000,
      cost: 0.0081,
      currency: 'USD',
      costUnknown: false,
      atLeast: false,
      live: false,
    });
  });

  it('has no cost, and says so, when its runs are in more than one currency', () => {
    const total = toTicketUsageTotal({ row: { ...ROW, currency_count: '2' } });

    expect(total).toMatchObject({ cost: null, costUnknown: true });
  });

  it('keeps a cost that is already unknown unknown', () => {
    const total = toTicketUsageTotal({
      row: { ...ROW, cost_total: null, cost_unknown: true },
    });

    expect(total).toMatchObject({ cost: null, costUnknown: true });
  });
});
