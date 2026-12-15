import { BoardSchema, TicketTimelineSchema } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { EMPTY_USAGE } from '../../src/entities/model-usage.ts';
import type { ModelUsage } from '../../src/entities/model-usage.ts';
import * as runManager from '../../src/managers/run-manager.ts';
import { claimNextRun } from '../../src/managers/worker-manager.ts';
import { fakeAgent } from './fake-agent.ts';
import { HEADLESS_WORKER, startHeadlessRun } from './run-lease-fixtures.ts';

// One attempt of a ticket. A null `usage` is an attempt that never started the agent. `write`
// says whether the worker got as far as the final usage write, and a null `end` leaves the run
// running.
export type Attempt = {
  usage: ModelUsage | null;
  write?: 'live' | 'final';
  end?: 'succeeded' | 'failed' | null;
};

export const usageOf = (overrides: Partial<ModelUsage> = {}): ModelUsage => ({
  ...EMPTY_USAGE,
  inputTokens: 1_000,
  outputTokens: 200,
  cacheWrite5mTokens: 50,
  cacheWrite1hTokens: 30,
  cacheReadTokens: 400,
  modelCalls: 3,
  models: ['claude-sonnet-5-5'],
  costUsd: 0.01,
  ...overrides,
});

const claimAnotherRun = async ({ db, ticketId }: { db: Knex; ticketId: number }) => {
  await runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME });
  const claim = await claimNextRun({
    db,
    workerId: HEADLESS_WORKER,
    agent: fakeAgent({ name: HEADLESS_AGENT_NAME, simulated: false }),
  });

  return claim!.run.id;
};

const playAttempt = async ({
  db,
  runId,
  attempt: { usage, write = 'final', end = 'failed' },
}: {
  db: Knex;
  runId: number;
  attempt: Attempt;
}) => {
  const lease = { db, runId, workerId: HEADLESS_WORKER };

  if (usage !== null) {
    await runManager.recordAgentStart({ ...lease, billing: 'api_key' });
    await (write === 'final' ? runManager.recordFinalUsage : runManager.recordUsage)({
      ...lease,
      usage,
    });
  }

  if (end !== null) {
    await runManager.updateOne({ db, runId, status: end });
  }
};

// The attempts run in order through the real writes, so the last one is the ticket's current run.
export const seedTicket = async ({
  db,
  attempts,
  number = 12,
}: {
  db: Knex;
  attempts: Attempt[];
  number?: number;
}): Promise<{ ticketId: number; runIds: number[] }> => {
  const [first, ...rest] = attempts;
  const { ticketId, runId } = await startHeadlessRun({ db, number });
  const runIds = [runId];

  await playAttempt({ db, runId, attempt: first! });

  for (const attempt of rest) {
    const nextId = await claimAnotherRun({ db, ticketId });

    runIds.push(nextId);
    await playAttempt({ db, runId: nextId, attempt });
  }

  return { ticketId, runIds };
};

export const readBoard = async ({ app }: { app: FastifyInstance }) =>
  BoardSchema.parse((await app.inject({ url: '/api/tickets' })).json()).tickets;

export const readTimeline = async ({ app, ticketId }: { app: FastifyInstance; ticketId: number }) =>
  TicketTimelineSchema.parse((await app.inject({ url: `/api/tickets/${ticketId}` })).json());
