import { MAX_AGENT_SESSIONS, type RunSummary } from '@agent-factory/contracts';

import styles from './SessionsLine.module.css';
import { sessionsCopy } from './sessions-copy.ts';

// A simulated run never runs sessions, and "0 of 3" before the first one only adds noise.
export const SessionsLine = ({ run }: { run: RunSummary }) => {
  if (run.simulated || run.sessionsStarted === 0) {
    return null;
  }

  return (
    <span className={styles.sessions}>
      {sessionsCopy.sessionsStarted({ started: run.sessionsStarted, max: MAX_AGENT_SESSIONS })}
    </span>
  );
};
