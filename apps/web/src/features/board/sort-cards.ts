import type { TicketCard } from '@agent-factory/contracts';

export const sortCardsByUpdatedDesc = ({ cards }: { cards: TicketCard[] }) =>
  [...cards].sort(
    (first, second) =>
      Date.parse(second.updatedAt) - Date.parse(first.updatedAt) || second.id - first.id,
  );
