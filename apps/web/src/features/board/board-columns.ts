import type { TicketCard, TicketStage } from '@agent-factory/contracts';

export const BOARD_COLUMNS: { stage: TicketStage; title: string }[] = [
  { stage: 'queued', title: 'Queued' },
  { stage: 'in_progress', title: 'In progress' },
  { stage: 'done', title: 'Done' },
  { stage: 'failed', title: 'Failed' },
];

export const groupCardsByStage = ({ cards }: { cards: TicketCard[] }) => {
  const grouped: Record<TicketStage, TicketCard[]> = {
    queued: [],
    in_progress: [],
    done: [],
    failed: [],
  };

  for (const card of cards) {
    grouped[card.stage].push(card);
  }

  return grouped;
};
