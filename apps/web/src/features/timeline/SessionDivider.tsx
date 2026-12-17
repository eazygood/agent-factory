import type { TimelineEvent } from '@agent-factory/contracts';

import { SimulatedBadge } from '../../shared/SimulatedBadge.tsx';
import styles from './SessionDivider.module.css';

// Each session's events follow its divider, so a repair loop reads as one block per session.
export const SessionDivider = ({ event }: { event: TimelineEvent }) => (
  <li className={styles.divider}>
    {/* One flex item, so the rules sit either side of the message and its badge together. */}
    <span>
      {event.message}
      {event.simulated && <SimulatedBadge />}
    </span>
  </li>
);
