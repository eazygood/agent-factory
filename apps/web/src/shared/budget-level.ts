export const NEAR_LIMIT_RATIO = 0.8;

export type BudgetLevel = 'normal' | 'near' | 'used';

// An owner can lower a budget after spending, so spent may be past the limit: both helpers hold
// for any spent >= 0.
export const budgetLevel = ({ spent, limit }: { spent: number; limit: number }): BudgetLevel => {
  if (spent >= limit) {
    return 'used';
  }

  return spent / limit >= NEAR_LIMIT_RATIO ? 'near' : 'normal';
};

export const usedFraction = ({ spent, limit }: { spent: number; limit: number }) =>
  Math.min(spent / limit, 1);
