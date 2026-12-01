import styles from './AgentChip.module.css';

export const AgentChip = ({ name }: { name: string }) => (
  <span className={styles.chip}>{name}</span>
);
