import { describe, expect, it } from 'vitest';

import { fakeRunPorts } from '../support/fake-run-ports.ts';
import { claimConfiguredRun, headlessAgent, runHeadless } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  captureQueries,
  insertedEventTypes,
  runWriteIsFirst,
  transactionsOf,
  writesRun,
} from '../support/query-capture.ts';

const FINISHING_EVENTS = ['pull_request_opened', 'run_finished'];
const NO_EVENTS: string[] = [];

const reportingAgent = () =>
  headlessAgent({
    workTicket: async ({ reportStep }) => {
      await reportStep({ type: 'file_inspected', message: 'Read src/map-limit.ts', payload: null });

      return { status: 'succeeded', message: 'done' };
    },
  });

describe('workClaimedHeadlessRun: transactions and lock order', () => {
  const db = useMigratedDatabase();

  const transactionsOfRun = async ({ failingCheck = false }: { failingCheck?: boolean }) => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      sandbox: {
        runCheck: () =>
          Promise.resolve({ exitCode: failingCheck ? 2 : 0, timedOut: false, rawOutputTail: '' }),
      },
    });
    const queries = await captureQueries({
      db,
      action: () => runHeadless({ db, claim, fake, agent: reportingAgent() }),
    });

    return transactionsOf({ queries });
  };

  it('keeps the agent steps out of the transactions that write the run', async () => {
    const transactions = await transactionsOfRun({});
    const stepTransactions = transactions.filter((transaction) => !writesRun({ transaction }));

    expect(stepTransactions.flatMap((transaction) => insertedEventTypes({ transaction }))).toEqual([
      'file_inspected',
    ]);
  });

  // Session and check events are fenced on the heartbeat, so they share the sweep's lock order.
  // A session's reserve and settle write the run row and the repo's counters, and no event.
  it('writes the run row before the event in every session, budget, check and success transaction', async () => {
    const owned = (await transactionsOfRun({})).filter((transaction) => writesRun({ transaction }));

    expect(owned.map((transaction) => insertedEventTypes({ transaction }))).toEqual([
      ['agent_session_started'],
      NO_EVENTS,
      NO_EVENTS,
      ['check_ran'],
      FINISHING_EVENTS,
    ]);
    expect(owned.every((transaction) => runWriteIsFirst({ transaction }))).toBe(true);
  });

  it('writes the run row before the event when the run gives up too', async () => {
    const owned = (await transactionsOfRun({ failingCheck: true })).filter((transaction) =>
      writesRun({ transaction }),
    );

    expect(insertedEventTypes({ transaction: owned.at(-1)! })).toEqual(['run_finished']);
    expect(owned.every((transaction) => runWriteIsFirst({ transaction }))).toBe(true);
  });
});
