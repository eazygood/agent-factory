import styles from './LimitBar.module.css';
import type { BudgetLevel } from './budget-level.ts';

const FULL_PERCENT = 100;

type LimitBarProps = {
  label: string;
  fraction: number;
  level: BudgetLevel;
};

// The amounts are written beside the bar, so it only has to say how full it is.
export const LimitBar = ({ label, fraction, level }: LimitBarProps) => (
  <span
    role="meter"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={FULL_PERCENT}
    aria-valuenow={Math.round(fraction * FULL_PERCENT)}
    className={styles.track}
    data-level={level}
  >
    <span className={styles.fill} style={{ width: `${fraction * FULL_PERCENT}%` }} />
  </span>
);
