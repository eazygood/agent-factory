import type { TimelineEvent as TimelineEventData } from '@agent-factory/contracts';

import { SimulatedBadge } from '../../shared/SimulatedBadge.tsx';
import { formatClockTime } from '../../shared/format.ts';
import styles from './TimelineEvent.module.css';

export const TimelineEvent = ({ event }: { event: TimelineEventData }) => (
  <li className={styles.event} data-duplicate={event.type === 'duplicate_ignored'}>
    <span className={styles.marker} data-kind={event.simulated ? 'simulated' : 'real'} />
    <time className={styles.time} dateTime={event.createdAt}>
      {formatClockTime({ from: event.createdAt })}
    </time>
    <span className={styles.actor}>{event.actor}</span>
    <span>
      {event.message}
      {event.simulated && <SimulatedBadge />}
    </span>
  </li>
);
