import type { TicketTimeline } from '@agent-factory/contracts';
import { Link } from '@tanstack/react-router';

import { StagePill } from '../../shared/StagePill.tsx';
import styles from './TimelineHeader.module.css';

export const TimelineHeader = ({ ticket }: { ticket: TicketTimeline['ticket'] }) => (
  <header className={styles.header}>
    <Link to="/" className={styles.back}>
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
      {ticket.currentRun && (
        <span className={styles.run}>
          {`Run #${ticket.currentRun.id} · ${ticket.currentRun.workerId ?? 'unassigned'}`}
        </span>
      )}
    </p>
  </header>
);
