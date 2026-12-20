import { describe, expect, it } from 'vitest';

import { NEAR_LIMIT_RATIO, budgetLevel, usedFraction } from '../src/shared/budget-level.ts';

describe('budgetLevel', () => {
  it.each([
    { spent: 0, limit: 25, level: 'normal' },
    { spent: 0.43, limit: 2, level: 'normal' },
    { spent: 1.59, limit: 2, level: 'normal' },
    { spent: 1.6, limit: 2, level: 'near' },
    { spent: 1.7, limit: 2, level: 'near' },
    { spent: 1.99, limit: 2, level: 'near' },
    { spent: 2, limit: 2, level: 'used' },
  ])('$spent of $limit is $level', ({ spent, limit, level }) => {
    expect(budgetLevel({ spent, limit })).toBe(level);
  });

  it('reads an overspent limit as used up, because an owner can lower a budget after spending', () => {
    expect(budgetLevel({ spent: 30, limit: 25 })).toBe('used');
  });

  it('starts "near" at 80 percent', () => {
    expect(NEAR_LIMIT_RATIO).toBe(0.8);
  });
});

describe('usedFraction', () => {
  it('is the share of the limit spent', () => {
    expect(usedFraction({ spent: 0.5, limit: 2 })).toBe(0.25);
  });

  it('never goes past a full bar', () => {
    expect(usedFraction({ spent: 30, limit: 25 })).toBe(1);
  });
});
