import styles from './FailedChecksBadge.module.css';
import { failedChecksCopy } from './failed-checks-copy.ts';

export const FailedChecksBadge = () => (
  <span className={styles.badge}>{failedChecksCopy.badge}</span>
);
