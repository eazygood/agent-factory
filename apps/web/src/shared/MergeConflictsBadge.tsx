import styles from './MergeConflictsBadge.module.css';
import { mergeConflictCopy } from './merge-conflict-copy.ts';

export const MergeConflictsBadge = () => (
  <span className={styles.badge}>{mergeConflictCopy.badge}</span>
);
