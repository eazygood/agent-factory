import { TicketTimelineSchema } from '@agent-factory/contracts';
import type { TicketTimeline } from '@agent-factory/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { buildApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config/index.ts';
import { intakeIssue } from '../../src/managers/intake-manager.ts';
import { workNextRun } from '../../src/managers/worker-manager.ts';
import { sampleIntake } from '../support/intake-fixtures.ts';
import { emptyTables, migrateFresh } from '../support/integration-db.ts';

describe('timeline persistence', () => {
  let app: FastifyInstance;
  const agent = createSimulatedAgent({ stepDelayMs: 0 });
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const config = loadConfig({ env: process.env });

  beforeAll(async () => {
    app = await buildApp({ config, logger: false });
    await migrateFresh({ db: app.db });
  });

  afterAll(() => app.close());

  beforeEach(() => emptyTables({ db: app.db }));

  const readTimeline = async ({
    server,
    ticketId,
  }: {
    server: FastifyInstance;
    ticketId: number;
  }) =>
    TicketTimelineSchema.parse(
      (await server.inject({ method: 'GET', url: `/api/tickets/${ticketId}` })).json(),
    );

  const runToCompletion = async () => {
    const { ticketId } = await intakeIssue({ db: app.db, intake: sampleIntake() });

    await workNextRun({ db: app.db, agent, workerId: 'worker-a', logger });

    return ticketId;
  };

  it('returns the full timeline oldest first after a run completes', async () => {
    const ticketId = await runToCompletion();

    const timeline = await readTimeline({ server: app, ticketId });

    expect(timeline.events.map((event) => event.type)).toEqual([
      'ticket_created',
      'run_queued',
      'run_claimed',
      'file_inspected',
      'edit_prepared',
      'check_ran',
      'run_finished',
    ]);
    expect(timeline.events.map((event) => event.simulated)).toEqual([
      false,
      false,
      false,
      true,
      true,
      true,
      true,
    ]);
    expect(timeline.events[2]).toMatchObject({
      type: 'run_claimed',
      actor: 'worker-a',
      payload: { agent: 'simulated' },
    });
    expect(timeline.ticket).toMatchObject({
      stage: 'done',
      currentRun: { status: 'succeeded', workerId: 'worker-a', simulated: true },
    });
  });

  it('returns the identical timeline from a freshly built app, as after a restart', async () => {
    const ticketId = await runToCompletion();
    const beforeRestart = await readTimeline({ server: app, ticketId });

    // A second app has its own pool, so closing it leaves the suite's connection alone.
    const restarted = await buildApp({ config, logger: false });
    let afterRestart: TicketTimeline;

    try {
      afterRestart = await readTimeline({ server: restarted, ticketId });
    } finally {
      await restarted.close();
    }

    expect(afterRestart).toEqual(beforeRestart);
  });
});
