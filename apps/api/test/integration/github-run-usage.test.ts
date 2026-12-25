import { describe, expect, it, vi } from 'vitest';

import { createRunLog } from '../../src/adapters/run-log-adapter.ts';
import type { CodingAgent } from '../../src/entities/coding-agent.ts';
import { addModelUsage } from '../../src/entities/model-usage.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import type { Run } from '../../src/entities/run.ts';
import { runAgentPhase } from '../../src/managers/github/run-pipeline/agent-phase.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { FAKE_GATE_ISOLATION } from '../support/fake-gate.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  headlessAgent,
  readEvents,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { messagesOf } from '../support/session-loop-fixtures.ts';
import { useRunLogDirectory } from '../support/run-log-directory.ts';
import { OTHER_WORKER } from '../support/run-lease-fixtures.ts';
import { FIRST_SHARE } from '../support/session-budget-fixtures.ts';
import {
  fakeModelAccess,
  FINAL_USAGE,
  LIVE_USAGE,
  phaseInput,
  readUsage,
  STAND_IN,
  succeedingAgent,
} from '../support/run-usage-fixtures.ts';

const SHARE_PRECISION_DIGITS = 4;

describe('the agent phase saves usage', () => {
  const db = useMigratedDatabase();
  const { logPath, readLog } = useRunLogDirectory();

  it('agent_started_at and billing are stored before the agent runs', async () => {
    const seen: Run['usage'][] = [];
    const agent = headlessAgent({
      workTicket: async ({ runId }) => {
        seen.push(await readUsage({ db, runId }));

        return { status: 'succeeded', message: 'Agent finished' };
      },
    });

    await runScenario({ db, ports: { modelAccess: fakeModelAccess().port }, agent });

    expect(seen).toEqual([
      expect.objectContaining({ billing: 'api_key', usageFinalAt: null, modelCalls: 0 }),
    ]);
    expect(seen[0]?.agentStartedAt).toBeInstanceOf(Date);
  });

  it('gives the agent the run id, the env from open and the control path', async () => {
    const workTicket = vi.fn<CodingAgent['workTicket']>(() =>
      Promise.resolve({ status: 'succeeded', message: 'Agent finished' }),
    );

    const { claim, fake } = await runScenario({
      db,
      ports: { modelAccess: fakeModelAccess().port },
      agent: headlessAgent({ workTicket }),
    });
    const runId = claim.run.id;

    expect(fake.inputsOf('modelAccess.open')).toEqual([
      {
        runId,
        allowance: expect.closeTo(FIRST_SHARE, SHARE_PRECISION_DIGITS) as number,
        onUsage: expect.any(Function) as () => void,
        onCall: expect.any(Function) as () => void,
      },
    ]);
    expect(workTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        runId,
        isolation: {
          network: FAKE_GATE_ISOLATION.network,
          env: { ANTHROPIC_API_KEY: STAND_IN, ...FAKE_GATE_ISOLATION.env },
        },
        controlPath: `/work/run-${runId}/claim-1/control`,
      }),
    );
  });

  it('final usage and usage_final_at are stored after the agent phase; checks and publish run after', async () => {
    const access = fakeModelAccess();
    const agent = succeedingAgent({ during: () => access.emit(LIVE_USAGE) });

    const { claim, fake, run } = await runScenario({
      db,
      ports: { modelAccess: access.port },
      agent,
    });
    const usage = await readUsage({ db, runId: claim.run.id });
    const names = fake.namesOf();
    const closedAt = names.indexOf('modelAccess.close');

    expect(run?.status).toBe('succeeded');
    expect(usage).toMatchObject({ ...FINAL_USAGE, billing: 'api_key' });
    expect(usage?.usageFinalAt).toBeInstanceOf(Date);
    expect(closedAt).toBeGreaterThan(-1);
    expect(names.indexOf('sandbox.runCheck')).toBeGreaterThan(closedAt);
    expect(names.indexOf('sandbox.exportPatch')).toBeGreaterThan(closedAt);
    expect(names.indexOf('github.openPullRequest')).toBeGreaterThan(closedAt);
  });

  it('lease lost before the agent starts: the agent never runs and nothing is written', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({ modelAccess: fakeModelAccess().port });
    const workTicket = vi.fn<CodingAgent['workTicket']>();
    const eventsBefore = await readEvents({ db, ticketId: claim.ticket.id });

    await db(DbTables.Runs).where({ id: claim.run.id }).update({ worker_id: OTHER_WORKER });

    const result = await runAgentPhase(
      await phaseInput({ db, claim, fake, agent: headlessAgent({ workTicket }) }),
    );

    expect(result).toBeNull();
    expect(workTicket).not.toHaveBeenCalled();
    expect(fake.namesOf().filter((name) => name.startsWith('modelAccess.'))).toEqual([]);
    expect(await readUsage({ db, runId: claim.run.id })).toBeNull();
    expect(await readEvents({ db, ticketId: claim.ticket.id })).toEqual(eventsBefore);
  });

  it('the stand-in from open is redacted from the run log', async () => {
    const agent = headlessAgent({
      workTicket: ({ writeLog, isolation }) => {
        writeLog(`calling the proxy with ${isolation.env.ANTHROPIC_API_KEY}`);

        return Promise.resolve({ status: 'succeeded', message: 'Agent finished' });
      },
    });

    await runScenario({
      db,
      ports: {
        modelAccess: fakeModelAccess().port,
        log: { open: () => createRunLog({ path: logPath() }) },
      },
      agent,
    });
    const content = await readLog();

    expect(content).not.toContain(STAND_IN);
    expect(content).toContain('calling the proxy with [REDACTED]');
  });

  it('agent error still closes the session and saves final usage', async () => {
    // Only the first session crashes, so the final usage is that session's plus the retry's.
    const workTicket = vi
      .fn<CodingAgent['workTicket']>()
      .mockRejectedValueOnce(new Error('agent crashed with sk-secret-detail'))
      .mockResolvedValue({ status: 'succeeded', message: 'Agent finished' });
    const agent = headlessAgent({ workTicket });

    const { claim, fake, events } = await runScenario({
      db,
      ports: { modelAccess: fakeModelAccess().port },
      agent,
    });
    const usage = await readUsage({ db, runId: claim.run.id });

    expect(messagesOf({ events, type: 'agent_session_ended' })[0]).toBe(
      `Agent session 1 ended: ${RUN_FAILURES.agentError}`,
    );
    expect(JSON.stringify(events)).not.toContain('sk-secret-detail');
    expect(fake.lines.join('\n')).toContain('sk-secret-detail');
    expect(fake.inputsOf('modelAccess.close')).toHaveLength(2);
    expect(usage).toMatchObject(addModelUsage({ base: FINAL_USAGE, session: FINAL_USAGE }));
    expect(usage?.usageFinalAt).toBeInstanceOf(Date);
  });
});
