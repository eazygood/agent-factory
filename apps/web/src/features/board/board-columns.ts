import type { TicketCard, TicketStage } from '@agent-factory/contracts';

import { STAGE_LABELS } from '../../shared/stage-labels.ts';

// No closed column: a closed ticket has left the board.
const BOARD_STAGES: TicketStage[] = ['queued', 'in_progress', 'review', 'done', 'failed'];

export const BOARD_COLUMNS = BOARD_STAGES.map((stage) => ({ stage, title: STAGE_LABELS[stage] }));

export const groupCardsByStage = ({ cards }: { cards: TicketCard[] }) => {
  const grouped: Record<TicketStage, TicketCard[]> = {
    queued: [],
    in_progress: [],
    review: [],
    done: [],
    failed: [],
    closed: [],
  };

  for (const card of cards) {
    grouped[card.stage].push(card);
  }

  return grouped;
};
