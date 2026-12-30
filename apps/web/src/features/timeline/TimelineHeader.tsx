import type { TicketTimeline } from '@agent-factory/contracts';
import { Link, useCanGoBack, useRouter } from '@tanstack/react-router';
import type { MouseEvent } from 'react';

import { FailedChecksBadge } from '../../shared/FailedChecksBadge.tsx';
import { MergeConflictsBadge } from '../../shared/MergeConflictsBadge.tsx';
import { RunCapMeter } from '../../shared/RunCapMeter.tsx';
import { SessionsLine } from '../../shared/SessionsLine.tsx';
import { StagePill } from '../../shared/StagePill.tsx';
import { UsageLine } from '../../shared/UsageLine.tsx';
import { RunLinks } from './RunLinks.tsx';
import styles from './TimelineHeader.module.css';

export const TimelineHeader = ({ ticket }: { ticket: TicketTimeline['ticket'] }) => {
  const router = useRouter();
  const canGoBack = useCanGoBack();

  // Stepping back restores the board exactly as it was left, including its ?repo= filter.
  const goBack = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!canGoBack) {
      return;
    }

    event.preventDefault();
    router.history.back();
  };

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.back} onClick={goBack}>
        ← Board
      </Link>
      <p className={styles.repo}>
        <span>
          {ticket.repo.owner}/{ticket.repo.name}
        </span>{' '}
        <span>#{ticket.issueNumber}</span>
      </p>
      <h1 className={styles.title}>{ticket.title}</h1>
      <p className={styles.status}>
        <StagePill stage={ticket.stage} />
        {ticket.hasMergeConflicts && <MergeConflictsBadge />}
        {ticket.hasFailedChecks && <FailedChecksBadge />}
        {ticket.currentRun && (
          <span className={styles.run}>
            {`Run #${ticket.currentRun.id} · ${ticket.currentRun.workerId ?? 'unassigned'}`}
          </span>
        )}
        {ticket.usageTotal && <UsageLine usage={ticket.usageTotal} />}
        <RunCapMeter run={ticket.currentRun} />
        {ticket.currentRun && <SessionsLine run={ticket.currentRun} />}
      </p>
      {ticket.currentRun && <RunLinks run={ticket.currentRun} />}
    </header>
  );
};
