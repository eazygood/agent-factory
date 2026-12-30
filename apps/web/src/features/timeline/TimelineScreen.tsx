import { isApiError } from '../../api/api-error.ts';
import { NOW_TICK_MS } from '../../api/poll-intervals.ts';
import { useTicketTimeline } from '../../api/ticket-queries.ts';
import { ErrorNotice } from '../../shared/ErrorNotice.tsx';
import { NotFoundScreen } from '../../shared/RouteFallbacks.tsx';
import { FixChecksButton } from '../../shared/FixChecksButton.tsx';
import { ResolveConflictsButton } from '../../shared/ResolveConflictsButton.tsx';
import { CloseButton } from '../../shared/CloseButton.tsx';
import { StopButton } from '../../shared/StopButton.tsx';
import { TryAgainButton } from '../../shared/TryAgainButton.tsx';
import { formatRelativeTime } from '../../shared/format.ts';
import { useNow } from '../../shared/use-now.ts';
import { RunList } from './RunList.tsx';
import { TimelineEvent } from './TimelineEvent.tsx';
import { TimelineHeader } from './TimelineHeader.tsx';
import styles from './TimelineScreen.module.css';
import { useTicketTitle } from './use-ticket-title.ts';

export const TimelineScreen = ({ ticketId }: { ticketId: number }) => {
  const timeline = useTicketTimeline({ ticketId });
  const now = useNow({ intervalMs: NOW_TICK_MS });

  useTicketTitle({ ticket: timeline.data?.ticket });

  if (timeline.isPending) {
    return <p role="status">Loading ticket…</p>;
  }

  // Only a first load fails hard; a failed poll keeps the last timeline on screen.
  if (timeline.isLoadingError) {
    if (isApiError({ error: timeline.error, code: 'not_found' })) {
      return <NotFoundScreen title="Ticket not found" message="There is no ticket with this id." />;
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
      <span className={styles.updated}>
        {`Updated ${formatRelativeTime({ from: new Date(timeline.dataUpdatedAt).toISOString(), now })}`}
      </span>
      <RunList runs={timeline.data.runs} />
      {timeline.data.ticket.stoppable && <StopButton ticketId={ticketId} />}
      {timeline.data.ticket.closable && <CloseButton ticketId={ticketId} />}
      {timeline.data.ticket.retryable && <TryAgainButton ticketId={ticketId} />}
      {timeline.data.ticket.conflictsResolvable && <ResolveConflictsButton ticketId={ticketId} />}
      {timeline.data.ticket.checksFixable && <FixChecksButton ticketId={ticketId} />}
      <ol aria-label="Timeline" className={styles.events}>
        {timeline.data.events.map((event) => (
          <TimelineEvent key={event.id} event={event} />
        ))}
      </ol>
    </div>
  );
};
