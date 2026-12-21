import { useBoard } from '../../api/board-queries.ts';
import { NOW_TICK_MS } from '../../api/poll-intervals.ts';
import { ErrorNotice } from '../../shared/ErrorNotice.tsx';
import { formatRelativeTime } from '../../shared/format.ts';
import { useNow } from '../../shared/use-now.ts';
import { BoardColumn } from './BoardColumn.tsx';
import styles from './BoardScreen.module.css';
import { BudgetStrip } from './BudgetStrip.tsx';
import { RepoFilter } from './RepoFilter.tsx';
import { TicketTable } from './TicketTable.tsx';
import { ViewSwitch } from './ViewSwitch.tsx';
import type { BoardView } from './ViewSwitch.tsx';
import { BOARD_COLUMNS, groupCardsByStage } from './board-columns.ts';
import { boardCopy } from './board-copy.ts';

type BoardScreenProps = {
  repoId: number | null;
  onSelectRepo: (repoId: number | null) => void;
  view: BoardView;
};

export const BoardScreen = ({ repoId, onSelectRepo, view }: BoardScreenProps) => {
  const board = useBoard({ repoId });
  const now = useNow({ intervalMs: NOW_TICK_MS });

  const renderBody = () => {
    if (board.isPending) {
      return <p role="status">{boardCopy.loading}</p>;
    }

    // Only a first load fails hard; a failed poll keeps the last board on screen.
    if (board.isLoadingError) {
      return (
        <ErrorNotice
          error={board.error}
          onRetry={() => void board.refetch()}
          isRetrying={board.isFetching}
        />
      );
    }

    if (board.data.tickets.length === 0) {
      return <p>{boardCopy.empty}</p>;
    }

    if (view === 'table') {
      return <TicketTable cards={board.data.tickets} now={now} />;
    }

    const cardsByStage = groupCardsByStage({ cards: board.data.tickets });

    return (
      <div className={styles.columns}>
        {BOARD_COLUMNS.map(({ stage, title }) => (
          <BoardColumn key={stage} title={title} cards={cardsByStage[stage]} now={now} />
        ))}
      </div>
    );
  };

  return (
    <div className={styles.board}>
      <header className={styles.header}>
        <h1 className={styles.title}>{boardCopy.title}</h1>
        <ViewSwitch view={view} />
        <RepoFilter repoId={repoId} onSelectRepo={onSelectRepo} />
        {board.data && (
          <span className={styles.updated}>
            {`Updated ${formatRelativeTime({ from: new Date(board.dataUpdatedAt).toISOString(), now })}`}
          </span>
        )}
      </header>
      <BudgetStrip />
      {renderBody()}
    </div>
  );
};
