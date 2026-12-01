import type { TicketCard as TicketCardData } from '@agent-factory/contracts';

import styles from './BoardColumn.module.css';
import { TicketCard } from './TicketCard.tsx';
import { boardCopy } from './board-copy.ts';

type BoardColumnProps = {
  title: string;
  cards: TicketCardData[];
  now: number;
};

export const BoardColumn = ({ title, cards, now }: BoardColumnProps) => (
  <section aria-label={boardCopy.columnLabel(title)} className={styles.column}>
    <h2 className={styles.heading}>{boardCopy.columnHeading({ title, count: cards.length })}</h2>
    {cards.length === 0 ? (
      <p className={styles.empty}>{boardCopy.emptyColumn}</p>
    ) : (
      <ul className={styles.cards}>
        {cards.map((card) => (
          <li key={card.id}>
            <TicketCard card={card} now={now} />
          </li>
        ))}
      </ul>
    )}
  </section>
);
