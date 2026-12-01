import styles from './ReportedByAgentLabel.module.css';
import { agentCopy } from './agent-copy.ts';

export const ReportedByAgentLabel = () => (
  <span className={styles.label}>{agentCopy.reportedBy}</span>
);
