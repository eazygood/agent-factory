import { Link } from '@tanstack/react-router';

import styles from './ViewSwitch.module.css';
import { boardCopy } from './board-copy.ts';

export const BOARD_VIEWS = ['board', 'table'] as const;

export type BoardView = (typeof BOARD_VIEWS)[number];

// The board is the default, so its link drops ?view= and "/" stays the board.
export const DEFAULT_BOARD_VIEW: BoardView = 'board';

// The router compares the whole search to decide a link is active, so ?view=board would mark
// neither link; aria-current follows the resolved view instead, exact matching keeps Board off.
export const ViewSwitch = ({ view }: { view: BoardView }) => (
  <nav aria-label={boardCopy.views.label} className={styles.switch}>
    {BOARD_VIEWS.map((option) => (
      <Link
        key={option}
        to="/"
        search={(prev) => ({ ...prev, view: option === DEFAULT_BOARD_VIEW ? undefined : option })}
        activeOptions={{ exact: true }}
        aria-current={option === view ? 'page' : undefined}
        className={styles.link}
      >
        {boardCopy.views[option]}
      </Link>
    ))}
  </nav>
);
