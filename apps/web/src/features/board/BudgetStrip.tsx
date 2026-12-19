import { useRepos } from '../../api/board-queries.ts';
import { BudgetRow } from './BudgetRow.tsx';
import styles from './BudgetStrip.module.css';
import { budgetCopy } from './budget-copy.ts';

// It shares the board filter's repositories query, and a failure here never touches the board.
export const BudgetStrip = () => {
  const repos = useRepos();

  const renderBody = () => {
    if (repos.isPending) {
      return <p role="status">{budgetCopy.loading}</p>;
    }

    // Only a first load fails hard; a failed refetch keeps the last budgets on screen.
    if (repos.isLoadingError) {
      return <p role="alert">{budgetCopy.error}</p>;
    }

    if (repos.data.repos.length === 0) {
      return <p>{budgetCopy.empty}</p>;
    }

    return (
      <ul className={styles.rows}>
        {repos.data.repos.map((repo) => (
          <BudgetRow key={repo.id} repo={repo} />
        ))}
      </ul>
    );
  };

  return (
    <section className={styles.strip} aria-label={budgetCopy.regionLabel}>
      {renderBody()}
    </section>
  );
};
