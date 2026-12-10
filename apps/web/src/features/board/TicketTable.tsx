import type { TicketCard } from '@agent-factory/contracts';

import styles from './TicketTable.module.css';
import { TicketTableRow } from './TicketTableRow.tsx';
import { boardCopy } from './board-copy.ts';
import { sortCardsByUpdatedDesc } from './sort-cards.ts';

type TicketTableProps = {
  cards: TicketCard[];
  now: number;
};

export const TicketTable = ({ cards, now }: TicketTableProps) => (
  <div className={styles.wrapper}>
    <table aria-label={boardCopy.tableLabel} className={styles.table}>
      <thead>
        <tr>
          {boardCopy.tableColumns.map((label) => (
            <th key={label} scope="col">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sortCardsByUpdatedDesc({ cards }).map((card) => (
          <TicketTableRow key={card.id} card={card} now={now} />
        ))}
      </tbody>
    </table>
  </div>
);
