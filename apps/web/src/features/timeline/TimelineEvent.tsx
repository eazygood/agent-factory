import type { TimelineEvent as TimelineEventData } from '@agent-factory/contracts';

import { ReportedByAgentLabel } from '../../shared/ReportedByAgentLabel.tsx';
import { SimulatedBadge } from '../../shared/SimulatedBadge.tsx';
import { isAgentReported } from '../../shared/agent-reported.ts';
import { formatClockTime } from '../../shared/format.ts';
import { SessionDivider } from './SessionDivider.tsx';
import styles from './TimelineEvent.module.css';

export const TimelineEvent = ({ event }: { event: TimelineEventData }) => {
  if (event.type === 'agent_session_started') {
    return <SessionDivider event={event} />;
  }

  return (
    <li className={styles.event} data-duplicate={event.type === 'duplicate_ignored'}>
      <span className={styles.marker} data-kind={event.simulated ? 'simulated' : 'real'} />
      <time className={styles.time} dateTime={event.createdAt}>
        {formatClockTime({ from: event.createdAt })}
      </time>
      <span className={styles.actor}>{event.actor}</span>
      <span>
        {event.message}
        {event.simulated && <SimulatedBadge />}
        {isAgentReported({ payload: event.payload }) && <ReportedByAgentLabel />}
      </span>
    </li>
  );
};
