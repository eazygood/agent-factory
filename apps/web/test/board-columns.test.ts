import type { TicketCard } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { BOARD_COLUMNS, groupCardsByStage } from '../src/features/board/board-columns.ts';

const buildCard = ({ id, stage }: Pick<TicketCard, 'id' | 'stage'>): TicketCard => ({
  id,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: id,
  title: `Ticket ${id}`,
  stage,
  currentRun: null,
  latestEvent: null,
  updatedAt: '2026-11-30T12:00:00.000Z',
});

describe('groupCardsByStage', () => {
  it('groups cards by stage and keeps the API order within a column', () => {
    const cards = [
      buildCard({ id: 1, stage: 'done' }),
      buildCard({ id: 2, stage: 'queued' }),
      buildCard({ id: 3, stage: 'done' }),
    ];

    const grouped = groupCardsByStage({ cards });

    expect(grouped.done.map((card) => card.id)).toEqual([1, 3]);
    expect(grouped.queued.map((card) => card.id)).toEqual([2]);
    expect(grouped.in_progress).toEqual([]);
    expect(grouped.failed).toEqual([]);
  });
});

describe('BOARD_COLUMNS', () => {
  it('lists the stages in pipeline order', () => {
    expect(BOARD_COLUMNS.map((column) => column.title)).toEqual([
      'Queued',
      'In progress',
      'Done',
      'Failed',
    ]);
  });
});
