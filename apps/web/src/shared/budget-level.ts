export const NEAR_LIMIT_RATIO = 0.8;

export type BudgetLevel = 'normal' | 'near' | 'used';

// An owner can lower a budget after spending, so spent may be past the limit: both helpers hold
// for any spent >= 0.
export const budgetLevel = ({
  spentUsd,
  limitUsd,
}: {
  spentUsd: number;
  limitUsd: number;
}): BudgetLevel => {
  if (spentUsd >= limitUsd) {
    return 'used';
  }

  return spentUsd / limitUsd >= NEAR_LIMIT_RATIO ? 'near' : 'normal';
};

export const usedFraction = ({ spentUsd, limitUsd }: { spentUsd: number; limitUsd: number }) =>
  Math.min(spentUsd / limitUsd, 1);
