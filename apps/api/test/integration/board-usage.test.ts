import { describe, expect, it } from 'vitest';

import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { useApiApp } from '../support/api-app.ts';
import { readBoard, readTimeline, seedTicket, usageOf } from '../support/board-usage-fixtures.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { captureQueries } from '../support/query-capture.ts';
import { startHeadlessRun } from '../support/run-lease-fixtures.ts';

// Above int32 and the sum of two bigints, so only a conversion that returns numbers passes.
const BIG_INPUT_TOKENS = 5_000_000_000;
const TICKETS_ON_THE_BIG_BOARD = 20;
const AGGREGATE_QUERY = /group by "?ticket_id"?/i;

const EXACT = usageOf({ inputTokens: BIG_INPUT_TOKENS });
const AT_LEAST = usageOf({
  inputTokens: 500,
  outputTokens: 100,
  cacheWrite5mTokens: 10,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 100,
  modelCalls: 2,
  unknownCalls: 1,
  costUsd: 0.004,
});

describe('usage on the board and the ticket timeline', () => {
  const { app } = useApiApp();
  const db = () => app().db;

  it('board card totals two attempts (one exact, one at least) with atLeast true', async () => {
    const { ticketId } = await seedTicket({
      db: db(),
      attempts: [{ usage: EXACT }, { usage: AT_LEAST }],
    });

    const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);

    expect(card?.usageTotal).toEqual({
      totalTokens: 5_000_001_390,
      inputTokens: 5_000_000_500,
      outputTokens: 300,
      cacheWriteTokens: 90,
      cacheReadTokens: 500,
      costUsd: 0.014,
      atLeast: true,
      live: false,
      costUnknown: false,
    });
    expect(card?.currentRun?.usage).toMatchObject({
      inputTokens: 500,
      unknownCalls: 1,
      costUsd: 0.004,
      billing: 'api_key',
      state: 'at_least',
    });
  });

  it('gives each ticket its own total', async () => {
    const small = await seedTicket({ db: db(), number: 1, attempts: [{ usage: AT_LEAST }] });
    const big = await seedTicket({ db: db(), number: 2, attempts: [{ usage: EXACT }] });

    const board = await readBoard({ app: app() });
    const totalOf = ({ ticketId }: { ticketId: number }) =>
      board.find((card) => card.id === ticketId)?.usageTotal;

    expect(totalOf(small)).toMatchObject({ inputTokens: 500, atLeast: true });
    expect(totalOf(big)).toMatchObject({ inputTokens: BIG_INPUT_TOKENS, atLeast: false });
  });

  it('a ticket whose runs never started the agent has usageTotal null', async () => {
    const queued = await intakeIssue({ db: db(), intake: sampleIntake({ number: 1 }) });
    const running = await startHeadlessRun({ db: db(), number: 2 });
    const failed = await seedTicket({ db: db(), number: 3, attempts: [{ usage: null }] });

    const board = await readBoard({ app: app() });

    for (const { ticketId } of [queued, running, failed]) {
      const card = board.find((entry) => entry.id === ticketId);

      expect(card?.usageTotal).toBeNull();
      expect(card?.currentRun?.usage).toBeNull();
    }

    const timeline = await readTimeline({ app: app(), ticketId: failed.ticketId });

    expect(timeline.ticket.usageTotal).toBeNull();
    expect(timeline.runs.map((run) => run.usage)).toEqual([null]);
  });

  it('an attempt that never started the agent adds nothing to the total', async () => {
    const { ticketId } = await seedTicket({
      db: db(),
      attempts: [{ usage: null }, { usage: EXACT }, { usage: null }],
    });

    const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);

    expect(card?.usageTotal).toMatchObject({ inputTokens: BIG_INPUT_TOKENS, atLeast: false });
    expect(card?.currentRun?.usage).toBeNull();
  });

  it('one unknown-cost attempt makes costUsd null and costUnknown true', async () => {
    const unpriced = usageOf({ models: ['claude-future-9'], costUsd: null });
    const { ticketId } = await seedTicket({
      db: db(),
      attempts: [{ usage: usageOf({ costUsd: 0.01 }) }, { usage: unpriced }],
    });

    const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);

    expect(card?.usageTotal).toMatchObject({
      inputTokens: 2_000,
      totalTokens: 3_360,
      costUsd: null,
      costUnknown: true,
      atLeast: false,
    });
    expect(card?.currentRun?.usage).toMatchObject({ costUsd: null, state: 'exact' });
  });

  it('the timeline lists every attempt newest first with its usage and state', async () => {
    const { ticketId, runIds } = await seedTicket({
      db: db(),
      attempts: [
        { usage: null },
        { usage: EXACT },
        { usage: AT_LEAST, write: 'live' },
        { usage: usageOf({ inputTokens: 70 }), write: 'live', end: null },
      ],
    });

    const timeline = await readTimeline({ app: app(), ticketId });

    expect(timeline.runs.map((run) => run.id)).toEqual([...runIds].reverse());
    expect(timeline.runs.map((run) => run.usage?.state ?? null)).toEqual([
      'live',
      'at_least',
      'exact',
      null,
    ]);
    expect(timeline.runs.map((run) => run.usage?.inputTokens ?? null)).toEqual([
      70,
      500,
      BIG_INPUT_TOKENS,
      null,
    ]);
    expect(timeline.runs[1]?.usage).toMatchObject({
      unknownCalls: 1,
      costUsd: 0.004,
      models: ['claude-sonnet-5-5'],
    });
    expect(timeline.runs.map((run) => run.status)).toEqual([
      'running',
      'failed',
      'failed',
      'failed',
    ]);
    expect(timeline.ticket.currentRun).toEqual(timeline.runs[0]);
    expect(timeline.ticket.usageTotal).toMatchObject({ atLeast: true, live: true });
    expect(timeline.events.length).toBeGreaterThan(0);
  });

  it('the board costs the same number of queries for 1 and 20 tickets', async () => {
    const boardQueries = async () => {
      let statusCode = 0;
      const queries = await captureQueries({
        db: db(),
        action: async () => {
          statusCode = (await app().inject({ url: '/api/tickets' })).statusCode;
        },
      });

      expect(statusCode).toBe(200);

      return queries;
    };

    await seedTicket({ db: db(), number: 1, attempts: [{ usage: EXACT }, { usage: AT_LEAST }] });
    const one = await boardQueries();

    for (let number = 2; number <= TICKETS_ON_THE_BIG_BOARD; number += 1) {
      await seedTicket({ db: db(), number, attempts: [{ usage: EXACT }, { usage: AT_LEAST }] });
    }

    const many = await boardQueries();
    const board = await readBoard({ app: app() });

    expect(board).toHaveLength(TICKETS_ON_THE_BIG_BOARD);
    expect(board.every((card) => card.usageTotal?.atLeast === true)).toBe(true);
    expect(many.length).toBe(one.length);
    expect(many.filter(({ sql }) => AGGREGATE_QUERY.test(sql))).toHaveLength(1);
  });
});
