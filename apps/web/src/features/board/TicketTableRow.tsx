import type { TicketCard } from '@agent-factory/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import type { MouseEvent } from 'react';

import { FailedChecksBadge } from '../../shared/FailedChecksBadge.tsx';
import { MergeConflictsBadge } from '../../shared/MergeConflictsBadge.tsx';
import { RunBadge } from '../../shared/RunBadge.tsx';
import { StagePill } from '../../shared/StagePill.tsx';
import { UsageLine } from '../../shared/UsageLine.tsx';
import { formatRelativeTime } from '../../shared/format.ts';
import styles from './TicketTable.module.css';
import { boardCopy } from './board-copy.ts';

type TicketTableRowProps = {
  card: TicketCard;
  now: number;
};

const agentOwner = ({ run }: { run: TicketCard['currentRun'] }) =>
  run?.agent && run.workerId
    ? boardCopy.agentOwner({ agent: run.agent, workerId: run.workerId })
    : boardCopy.unassigned;

export const TicketTableRow = ({ card, now }: TicketTableRowProps) => {
  const navigate = useNavigate();

  // A click on the real link stays with the link, so cmd-click and the keyboard keep working.
  const openTicket = (event: MouseEvent<HTMLTableRowElement>) => {
    if (event.target instanceof Element && event.target.closest('a')) {
      return;
    }

    void navigate({ to: '/tickets/$ticketId', params: { ticketId: card.id } });
  };

  return (
    <tr className={styles.row} onClick={openTicket}>
      <td>
        {card.repo.owner}/{card.repo.name}
      </td>
      <td>
        <Link to="/tickets/$ticketId" params={{ ticketId: card.id }} className={styles.title}>
          {`#${card.issueNumber} ${card.title}`}
        </Link>
      </td>
      <td>
        <StagePill stage={card.stage} />
        {card.currentRun && <RunBadge run={card.currentRun} />}
        {card.hasMergeConflicts && <MergeConflictsBadge />}
        {card.hasFailedChecks && <FailedChecksBadge />}
      </td>
      <td>{agentOwner({ run: card.currentRun })}</td>
      <td>{card.latestEvent?.message ?? boardCopy.noActivity}</td>
      <td className={styles.usage}>{card.usageTotal && <UsageLine usage={card.usageTotal} />}</td>
      <td className={styles.time}>{formatRelativeTime({ from: card.updatedAt, now })}</td>
    </tr>
  );
};
