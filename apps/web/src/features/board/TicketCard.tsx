import type { TicketCard as TicketCardData } from '@agent-factory/contracts';
import { Link } from '@tanstack/react-router';
import type { CSSProperties } from 'react';

import { FailedChecksBadge } from '../../shared/FailedChecksBadge.tsx';
import { MergeConflictsBadge } from '../../shared/MergeConflictsBadge.tsx';
import { RunBadge } from '../../shared/RunBadge.tsx';
import { RunCapMeter } from '../../shared/RunCapMeter.tsx';
import { SessionsLine } from '../../shared/SessionsLine.tsx';
import { CloseButton } from '../../shared/CloseButton.tsx';
import { StopButton } from '../../shared/StopButton.tsx';
import { TryAgainButton } from '../../shared/TryAgainButton.tsx';
import { UsageLine } from '../../shared/UsageLine.tsx';
import { formatRelativeTime } from '../../shared/format.ts';
import { PullRequestLink } from './PullRequestLink.tsx';
import styles from './TicketCard.module.css';
import { boardCopy } from './board-copy.ts';
import { repoColour } from './repo-colour.ts';

type TicketCardProps = {
  card: TicketCardData;
  now: number;
};

// The palette is per repository at runtime, so it reaches the stylesheet as custom properties.
const colourVars = ({ repoId }: { repoId: number }) => {
  const colour = repoColour({ repoId });

  return {
    '--repo-chip': colour.chip,
    '--repo-text': colour.text,
    '--repo-edge': colour.edge,
  } as CSSProperties;
};

export const TicketCard = ({ card, now }: TicketCardProps) => {
  const pullRequestUrl = card.currentRun?.pullRequestUrl ?? null;

  return (
    <div className={styles.wrap} data-has-pull-request={pullRequestUrl !== null}>
      <Link
        to="/tickets/$ticketId"
        params={{ ticketId: card.id }}
        className={styles.card}
        style={colourVars({ repoId: card.repo.id })}
      >
        <span className={styles.repoRow}>
          <span className={styles.chip}>
            {card.repo.owner}/{card.repo.name}
          </span>
          {card.currentRun && <RunBadge run={card.currentRun} />}
          {card.hasMergeConflicts && <MergeConflictsBadge />}
          {card.hasFailedChecks && <FailedChecksBadge />}
        </span>
        <span className={styles.title}>{`#${card.issueNumber} ${card.title}`}</span>
        {card.latestEvent && (
          <span className={styles.action} data-stage={card.stage}>
            {card.latestEvent.message}
          </span>
        )}
        {card.usageTotal && <UsageLine usage={card.usageTotal} />}
        <RunCapMeter run={card.currentRun} />
        {card.currentRun && <SessionsLine run={card.currentRun} />}
        <span className={styles.meta}>
          <span>{card.currentRun?.workerId ?? boardCopy.unassigned}</span>
          <span>{formatRelativeTime({ from: card.updatedAt, now })}</span>
        </span>
      </Link>
      {pullRequestUrl && <PullRequestLink url={pullRequestUrl} />}
      {card.stoppable && <StopButton ticketId={card.id} />}
      {card.closable && <CloseButton ticketId={card.id} />}
      {card.stage === 'failed' && card.retryable && <TryAgainButton ticketId={card.id} />}
    </div>
  );
};
