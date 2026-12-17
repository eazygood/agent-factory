import { describe, expect, it } from 'vitest';

import { usageStateOf } from '../../src/entities/model-usage.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useApiApp } from '../support/api-app.ts';
import { readBoard, readTimeline, seedTicket, usageOf } from '../support/board-usage-fixtures.ts';

const UNKNOWN_CALLS = 2;

// Every status a started run can have, with and without the final write, with and without a
// call whose usage could not be read, marked incomplete or not: the SQL on the board must agree
// with usageStateOf on `atLeast`. `live` is its own read: a run that is running with no final
// write, so a running run marked incomplete is both `atLeast` and `live`.
const COMBINATIONS = (['running', 'succeeded', 'failed'] as const).flatMap((status) =>
  [true, false].flatMap((finalWritten) =>
    [0, UNKNOWN_CALLS].flatMap((unknownCalls) =>
      [false, true].map((usageIncomplete) => ({
        status,
        finalWritten,
        unknownCalls,
        usageIncomplete,
      })),
    ),
  ),
);

describe('the state of an attempt on the board', () => {
  const { app } = useApiApp();
  const db = () => app().db;

  it.each(COMBINATIONS)(
    'agrees with usageStateOf for $status, final write $finalWritten, $unknownCalls unknown calls, incomplete $usageIncomplete',
    async ({ status, finalWritten, unknownCalls, usageIncomplete }) => {
      const { ticketId, runIds } = await seedTicket({
        db: db(),
        attempts: [
          {
            usage: usageOf({ unknownCalls }),
            write: finalWritten ? 'final' : 'live',
            end: status === 'running' ? null : status,
          },
        ],
      });

      await db()(DbTables.Runs)
        .where({ id: runIds[0] })
        .update({ usage_incomplete: usageIncomplete });

      const state = usageStateOf({
        status,
        usageFinalAt: finalWritten ? new Date() : null,
        unknownCalls,
        usageIncomplete,
      });

      const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);
      const timeline = await readTimeline({ app: app(), ticketId });

      expect(card?.currentRun?.usage?.state).toBe(state);
      expect(timeline.runs[0]?.usage?.state).toBe(state);
      expect(card?.usageTotal).toMatchObject({
        atLeast: state === 'at_least',
        live: status === 'running' && !finalWritten,
      });
    },
  );

  it('an incomplete run is at least for good', async () => {
    const { ticketId, runIds } = await seedTicket({
      db: db(),
      attempts: [{ usage: usageOf(), write: 'final', end: 'succeeded' }],
    });

    await db()(DbTables.Runs).where({ id: runIds[0] }).update({ usage_incomplete: true });

    const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);
    const timeline = await readTimeline({ app: app(), ticketId });

    expect(card?.usageTotal).toMatchObject({ atLeast: true, live: false });
    expect(card?.currentRun?.usage?.state).toBe('at_least');
    expect(timeline.runs[0]?.usage?.state).toBe('at_least');
  });

  it('treats a run with agent_started_at but no billing as one that never started', async () => {
    const { ticketId, runIds } = await seedTicket({
      db: db(),
      attempts: [{ usage: usageOf() }],
    });

    await db()(DbTables.Runs).where({ id: runIds[0] }).update({ billing: null });

    const card = (await readBoard({ app: app() })).find((entry) => entry.id === ticketId);

    expect(card?.currentRun?.usage).toBeNull();
    expect(card?.usageTotal).toBeNull();
  });
});
