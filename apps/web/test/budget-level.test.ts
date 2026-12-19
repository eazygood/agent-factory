import { describe, expect, it } from 'vitest';

import { NEAR_LIMIT_RATIO, budgetLevel, usedFraction } from '../src/shared/budget-level.ts';

describe('budgetLevel', () => {
  it.each([
    { spentUsd: 0, limitUsd: 25, level: 'normal' },
    { spentUsd: 0.43, limitUsd: 2, level: 'normal' },
    { spentUsd: 1.59, limitUsd: 2, level: 'normal' },
    { spentUsd: 1.6, limitUsd: 2, level: 'near' },
    { spentUsd: 1.7, limitUsd: 2, level: 'near' },
    { spentUsd: 1.99, limitUsd: 2, level: 'near' },
    { spentUsd: 2, limitUsd: 2, level: 'used' },
  ])('$spentUsd of $limitUsd is $level', ({ spentUsd, limitUsd, level }) => {
    expect(budgetLevel({ spentUsd, limitUsd })).toBe(level);
  });

  it('reads an overspent limit as used up, because an owner can lower a budget after spending', () => {
    expect(budgetLevel({ spentUsd: 30, limitUsd: 25 })).toBe('used');
  });

  it('starts "near" at 80 percent', () => {
    expect(NEAR_LIMIT_RATIO).toBe(0.8);
  });
});

describe('usedFraction', () => {
  it('is the share of the limit spent', () => {
    expect(usedFraction({ spentUsd: 0.5, limitUsd: 2 })).toBe(0.25);
  });

  it('never goes past a full bar', () => {
    expect(usedFraction({ spentUsd: 30, limitUsd: 25 })).toBe(1);
  });
});
