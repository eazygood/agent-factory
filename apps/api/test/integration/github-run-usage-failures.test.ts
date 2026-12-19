import { describe, expect, it, vi } from 'vitest';

import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  capturingLogger,
  claimConfiguredRun,
  headlessAgent,
  readEvents,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { messagesOf } from '../support/session-loop-fixtures.ts';
import { waitFor } from '../support/wait-for.ts';
import {
  fakeModelAccess,
  FINAL_USAGE,
  LIVE_USAGE,
  readUsage,
  succeedingAgent,
} from '../support/run-usage-fixtures.ts';

const WAIT_TIMEOUT_MS = 5_000;
const WAIT_INTERVAL_MS = 20;
// Postgres refuses a NUL in text, so it fails the usage write alone; a cost too big for the column
// would fail the session's charge as well, and that halts the run (github-run-budget-settle-retry).
const UNSTORABLE_MODEL = 'claude-sonnet-5-5\u0000';

describe('the agent phase when usage handling fails', () => {
  const db = useMigratedDatabase();

  it('saves live usage while the agent is still running', async () => {
    const access = fakeModelAccess();
    let saved: Awaited<ReturnType<typeof readUsage>> = null;
    const agent = headlessAgent({
      workTicket: async ({ runId }) => {
        access.emit(LIVE_USAGE);
        await waitFor({
          check: async () => {
            saved = await readUsage({ db, runId });

            return saved?.usageUpdatedAt != null;
          },
          timeoutMs: WAIT_TIMEOUT_MS,
          intervalMs: WAIT_INTERVAL_MS,
        });

        return { status: 'succeeded', message: 'Agent finished' };
      },
    });

    await runScenario({ db, ports: { modelAccess: access.port }, agent });

    expect(saved).toMatchObject({ ...LIVE_USAGE, usageFinalAt: null });
  });

  it('open throwing: the agent never runs, the run fails and close is not called', async () => {
    const workTicket = vi.fn<CodingAgent['workTicket']>();
    const open = vi.fn(() => {
      throw new Error('session already open for run 7');
    });

    const { claim, fake, events } = await runScenario({
      db,
      ports: { modelAccess: { open } },
      agent: headlessAgent({ workTicket }),
    });

    expect(workTicket).not.toHaveBeenCalled();
    expect(fake.namesOf()).not.toContain('modelAccess.close');
    expect(messagesOf({ events, type: 'agent_session_ended' })[0]).toBe(
      `Agent session 1 ended: ${RUN_FAILURES.agentError}`,
    );
    expect(JSON.stringify(events)).not.toContain('already open');
    expect(fake.lines.join('\n')).toContain('session already open for run 7');
    expect(await readUsage({ db, runId: claim.run.id })).toBeNull();
  });

  it('close throwing: the outcome stands, the error is logged and no final is written', async () => {
    const close = vi.fn(() => Promise.reject(new Error('no open session for run 7')));

    const { claim, fake, run, events } = await runScenario({
      db,
      ports: { modelAccess: { ...fakeModelAccess().port, close } },
      agent: succeedingAgent(),
    });
    const usage = await readUsage({ db, runId: claim.run.id });

    expect(run?.status).toBe('succeeded');
    expect(JSON.stringify(events)).not.toContain('no open session');
    expect(fake.lines.join('\n')).toContain('no open session for run 7');
    expect(usage?.usageFinalAt).toBeNull();
    expect(usage?.billing).toBe('api_key');
  });

  it('a failed final save is reported and does not change the outcome', async () => {
    const unsavable = { ...FINAL_USAGE, models: [UNSTORABLE_MODEL] };
    const claim = await claimConfiguredRun({ db });
    const logger = capturingLogger();
    const fake = fakeRunPorts({ modelAccess: fakeModelAccess({ final: unsavable }).port });

    const run = await runHeadless({ db, claim, fake, agent: succeedingAgent(), logger });
    const usage = await readUsage({ db, runId: claim.run.id });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run?.status).toBe('succeeded');
    expect(logger.errors.map(({ message }) => message)).toContain('final usage save failed');
    expect(JSON.stringify(events)).not.toContain('byte sequence');
    expect(usage?.usageFinalAt).toBeNull();
  });
});
