import type { RepoView } from '@agent-factory/contracts';

import { LimitBar } from '../../shared/LimitBar.tsx';
import { budgetLevel, usedFraction } from '../../shared/budget-level.ts';
import { formatMoney } from '../../shared/usage-format.ts';
import styles from './BudgetRow.module.css';
import { budgetCopy } from './budget-copy.ts';

export const BudgetRow = ({ repo }: { repo: RepoView }) => {
  const { monthlyBudget, spent, currency, usedUp } = repo.budget;
  const spend = budgetCopy.spend({
    spent: formatMoney({ amount: spent, currency }),
    budget: formatMoney({ amount: monthlyBudget, currency }),
  });
  // The API says when too little is left to start a session, which can be before the spend
  // reaches the budget, so its word wins over the ratio.
  const level = usedUp ? 'used' : budgetLevel({ spent, limit: monthlyBudget });

  return (
    <li className={styles.row}>
      <span className={styles.name}>
        {repo.owner}/{repo.name}
      </span>
      <LimitBar
        label={budgetCopy.barLabel({ repo: `${repo.owner}/${repo.name}` })}
        fraction={usedFraction({ spent, limit: monthlyBudget })}
        level={level}
      />
      <span className={styles.spend}>{usedUp ? `${spend}${budgetCopy.usedUpSuffix}` : spend}</span>
    </li>
  );
};
