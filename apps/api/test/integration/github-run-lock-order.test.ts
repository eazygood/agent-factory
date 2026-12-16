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
          Promise.resolve({ exitCode: failingCheck ? 2 : 0, timedOut: false, outputTail: '' }),
      },
    });
    const queries = await captureQueries({
      db,
      action: () => runHeadless({ db, claim, fake, agent: reportingAgent() }),
    });

    return transactionsOf({ queries });
  };

  it('keeps every step and check event out of the transactions that write the run', async () => {
    const transactions = await transactionsOfRun({});
    const stepTransactions = transactions.filter((transaction) => !writesRun({ transaction }));

    expect(stepTransactions.flatMap((transaction) => insertedEventTypes({ transaction }))).toEqual([
      'file_inspected',
      'check_ran',
    ]);

    for (const transaction of transactions.filter((tx) => writesRun({ transaction: tx }))) {
      expect(
        insertedEventTypes({ transaction }).every((type) => FINISHING_EVENTS.includes(type)),
      ).toBe(true);
    }
  });

  it('writes the run row before the event in the success transaction', async () => {
    const transactions = await transactionsOfRun({});
    const finishing = transactions.filter((transaction) => writesRun({ transaction }));

    expect(finishing).toHaveLength(1);
    expect(insertedEventTypes({ transaction: finishing[0]! })).toEqual(FINISHING_EVENTS);
    expect(runWriteIsFirst({ transaction: finishing[0]! })).toBe(true);
  });

  it('writes the run row before the event in the failure transaction too', async () => {
    const transactions = await transactionsOfRun({ failingCheck: true });
    const finishing = transactions.filter((transaction) => writesRun({ transaction }));

    expect(finishing).toHaveLength(1);
    expect(insertedEventTypes({ transaction: finishing[0]! })).toEqual(['run_finished']);
    expect(runWriteIsFirst({ transaction: finishing[0]! })).toBe(true);
  });
});
