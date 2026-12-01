import { Link } from '@tanstack/react-router';

import { isApiError } from '../../api/api-error.ts';
import { useTicketTimeline } from '../../api/ticket-queries.ts';
import { ErrorNotice } from '../../shared/ErrorNotice.tsx';
import { TimelineEvent } from './TimelineEvent.tsx';
import { TimelineHeader } from './TimelineHeader.tsx';
import styles from './TimelineScreen.module.css';

export const TimelineScreen = ({ ticketId }: { ticketId: number }) => {
  const timeline = useTicketTimeline({ ticketId });

  if (timeline.isPending) {
    return <p role="status">Loading ticket…</p>;
  }

  // Only a first load fails hard; a failed poll keeps the last timeline on screen.
  if (timeline.isLoadingError) {
    if (isApiError({ error: timeline.error, code: 'not_found' })) {
      return (
        <>
          <h1>Ticket not found</h1>
          <p>There is no ticket with this id.</p>
          <Link to="/">Back to the board</Link>
        </>
      );
    }

    return (
      <ErrorNotice
        error={timeline.error}
        onRetry={() => void timeline.refetch()}
        isRetrying={timeline.isFetching}
      />
    );
  }

  return (
    <div className={styles.timeline}>
      <TimelineHeader ticket={timeline.data.ticket} />
      <ol aria-label="Timeline" className={styles.events}>
        {timeline.data.events.map((event) => (
          <TimelineEvent key={event.id} event={event} />
        ))}
      </ol>
    </div>
  );
};
