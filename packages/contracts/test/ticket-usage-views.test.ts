import { describe, expect, it } from 'vitest';

import { TicketCardSchema, TicketTimelineSchema } from '../src/index.ts';
import { CARD, RUN, TOTAL, USAGE, without } from './usage-fixtures.ts';

describe('TicketCardSchema usageTotal', () => {
  it('carries the total, or null for a ticket whose runs never started the agent', () => {
    expect(TicketCardSchema.parse(CARD).usageTotal).toEqual(TOTAL);
    expect(TicketCardSchema.parse({ ...CARD, usageTotal: null }).usageTotal).toBeNull();
  });

  it('rejects a card without the usageTotal key', () => {
    expect(TicketCardSchema.safeParse(without({ from: CARD, field: 'usageTotal' })).success).toBe(
      false,
    );
  });
});

describe('TicketTimelineSchema runs', () => {
  const ticket = without({ from: CARD, field: 'latestEvent' });
  const older = { ...RUN, id: 2, status: 'failed', usage: null };

  it('lists the runs in the order given', () => {
    const timeline = TicketTimelineSchema.parse({ ticket, events: [], runs: [RUN, older] });

    expect(timeline.runs.map((run) => run.id)).toEqual([3, 2]);
    expect(timeline.ticket.usageTotal).toEqual(TOTAL);
  });

  it('accepts no runs and rejects a timeline without the runs key', () => {
    expect(TicketTimelineSchema.parse({ ticket, events: [], runs: [] }).runs).toEqual([]);
    expect(TicketTimelineSchema.safeParse({ ticket, events: [] }).success).toBe(false);
  });

  it('rejects a run whose usage is malformed', () => {
    const bad = { ...older, usage: { ...USAGE, state: 'estimated' } };

    expect(TicketTimelineSchema.safeParse({ ticket, events: [], runs: [bad] }).success).toBe(false);
  });
});
