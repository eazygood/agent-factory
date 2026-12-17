import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { GithubPort } from '../../src/entities/run-ports.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { fakeRunPorts } from './fake-run-ports.ts';
import { recordingWaits } from './fake-waits.ts';
import { claimConfiguredRun, readEvents, runHeadless } from './github-run-fixtures.ts';

type Interruption = { db: Knex; controller: AbortController };

// What ends a run while a call to GitHub is in flight, and what the run is left with: a stop is
// written as a failure, a lost lease leaves the run to the sweep and writes nothing.
export type Cause = {
  name: string;
  interrupt: (input: Interruption) => Promise<void>;
  runStatus: 'failed' | undefined;
  finishedMessages: string[];
};

export const CAUSES: Cause[] = [
  {
    name: 'a stop',
    interrupt: ({ controller }) => {
      controller.abort();

      return Promise.resolve();
    },
    runStatus: 'failed',
    finishedMessages: [RUN_FAILURES.stoppedByOperator],
  },
  {
    name: 'a lost lease',
    interrupt: async ({ db }) => {
      await sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: 0, actor: 'sweeper-1' });
    },
    runStatus: undefined,
    finishedMessages: [],
  },
];

// The call resolves or rejects as it would; the cause lands while it is awaited.
export const interruptedAfter =
  <Input, Output>({
    call,
    interrupt,
  }: {
    call: (input: Input) => Promise<Output>;
    interrupt: () => Promise<void>;
  }) =>
  async (input: Input): Promise<Output> => {
    try {
      return await call(input);
    } finally {
      await interrupt();
    }
  };

// One claimed run worked to its end. `github` is given the interruption to hang on one of its calls.
export const runInterrupted = async ({
  db,
  cause,
  github,
}: {
  db: Knex;
  cause: Cause;
  github: (interrupt: () => Promise<void>) => Partial<GithubPort>;
}) => {
  const controller = new AbortController();
  const waits = recordingWaits();
  const claim = await claimConfiguredRun({ db });
  const fake = fakeRunPorts({ github: github(() => cause.interrupt({ db, controller })) });
  const run = await runHeadless({
    db,
    claim,
    fake,
    signal: controller.signal,
    waitBeforeNextAttempt: waits.waitBeforeNextAttempt,
  });
  const events = await readEvents({ db, ticketId: claim.ticket.id });

  return { claim, run, events, fake, waits };
};
