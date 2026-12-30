import type { TicketCard } from '@agent-factory/contracts';
import { describe, expect, it } from 'vitest';

import { BOARD_COLUMNS, groupCardsByStage } from '../src/features/board/board-columns.ts';
import { sortCardsByUpdatedDesc } from '../src/features/board/sort-cards.ts';

const buildCard = ({
  id,
  stage,
  updatedAt = '2026-11-30T12:00:00.000Z',
}: Pick<TicketCard, 'id' | 'stage'> & Partial<Pick<TicketCard, 'updatedAt'>>): TicketCard => ({
  id,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: id,
  title: `Ticket ${id}`,
  stage,
  currentRun: null,
  latestEvent: null,
  usageTotal: null,
  retryable: false,
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt,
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

  it('puts a review card under review', () => {
    const grouped = groupCardsByStage({ cards: [buildCard({ id: 4, stage: 'review' })] });

    expect(grouped.review.map((card) => card.id)).toEqual([4]);
  });
});

describe('BOARD_COLUMNS', () => {
  it('lists the stages in pipeline order', () => {
    expect(BOARD_COLUMNS.map((column) => column.title)).toEqual([
      'Queued',
      'In progress',
      'Review',
      'Done',
      'Failed',
    ]);
  });
});

describe('sortCardsByUpdatedDesc', () => {
  const cards = [
    buildCard({ id: 1, stage: 'queued', updatedAt: '2026-11-30T10:00:00.000Z' }),
    buildCard({ id: 2, stage: 'queued', updatedAt: '2026-11-30T12:00:00.000Z' }),
    buildCard({ id: 3, stage: 'queued', updatedAt: '2026-11-30T11:00:00.000Z' }),
  ];

  it('orders cards newest first and leaves the input array unchanged', () => {
    const sorted = sortCardsByUpdatedDesc({ cards });

    expect(sorted.map((card) => card.id)).toEqual([2, 3, 1]);
    expect(cards.map((card) => card.id)).toEqual([1, 2, 3]);
  });

  it('breaks a tie by id, highest first', () => {
    const tied = [
      buildCard({ id: 4, stage: 'done' }),
      buildCard({ id: 6, stage: 'done' }),
      buildCard({ id: 5, stage: 'done' }),
    ];

    expect(sortCardsByUpdatedDesc({ cards: tied }).map((card) => card.id)).toEqual([6, 5, 4]);
  });
});
