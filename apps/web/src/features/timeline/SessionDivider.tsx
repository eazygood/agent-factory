import type { TimelineEvent } from '@agent-factory/contracts';

import { SimulatedBadge } from '../../shared/SimulatedBadge.tsx';
import styles from './SessionDivider.module.css';

// Each session's events follow its divider, so a repair loop reads as one block per session.
export const SessionDivider = ({ event }: { event: TimelineEvent }) => (
  <li className={styles.divider}>
    <span className={styles.label}>
      {event.message}
      {event.simulated && <SimulatedBadge />}
    </span>
  </li>
);
