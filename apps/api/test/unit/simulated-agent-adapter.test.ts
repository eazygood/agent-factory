import { describe, expect, it } from 'vitest';

import { EMPTY_CONVERSATION } from '../../src/entities/run-conversation.ts';
import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import {
  FIRST_SESSION_BRIEF,
  SIMULATED_AGENT_INPUT,
  SIMULATED_FAIL_CHECK_LABEL,
  type AgentStep,
  type SessionBrief,
} from '../../src/entities/coding-agent.ts';
import { NO_NETWORK_ISOLATION } from '../../src/entities/run-isolation.ts';
import type { Ticket } from '../../src/entities/ticket.ts';

const ticketWith = ({ labels }: { labels: string[] }): Ticket => ({
  id: 1,
  repoId: 1,
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  body: null,
  labels,
  stage: 'in_progress',
  createdAt: new Date(),
  updatedAt: new Date(),
  hasMergeConflicts: false,
  hasFailedChecks: false,
  issueClosed: false,
});

const work = async ({
  labels,
  brief = FIRST_SESSION_BRIEF,
  workspacePath = null,
  signal = new AbortController().signal,
}: {
  labels: string[];
  brief?: SessionBrief;
  workspacePath?: string | null;
  signal?: AbortSignal;
}) => {
  const steps: AgentStep[] = [];
  const written: string[] = [];
  const agent = createSimulatedAgent({ stepDelayMs: 0 });
  const outcome = await agent.workTicket({
    ticket: ticketWith({ labels }),
    brief,
    workspacePath,
    signal,
    conversation: EMPTY_CONVERSATION,
    runId: 1,
    isolation: NO_NETWORK_ISOLATION,
    controlPath: null,
    writeLog: (line) => {
      written.push(line);
    },
    reportStep: (step) => {
      steps.push(step);

      return Promise.resolve();
    },
  });

  return { agent, steps, outcome, written };
};

describe('createSimulatedAgent', () => {
  it('reports inspect, edit and a passing check, then succeeds', async () => {
    const { agent, steps, outcome } = await work({ labels: [] });

    expect(steps.map((step) => step.message)).toEqual([
      'Inspected src/map-limit.ts',
      'Prepared edit: 2 files changed',
      'Ran check pnpm test: passed',
    ]);
    expect(steps.map((step) => step.type)).toEqual([
      'file_inspected',
      'edit_prepared',
      'check_ran',
    ]);
    expect(steps.map((step) => step.payload)).toEqual([
      { path: 'src/map-limit.ts' },
      { filesChanged: 2 },
      { command: 'pnpm test', passed: true },
    ]);
    expect(outcome).toEqual({ status: 'succeeded', message: 'Run succeeded' });
    expect(agent).toMatchObject({ name: 'simulated', simulated: true });
  });

  it('ignores the workspace, the signal and the log', async () => {
    const { steps, outcome, written } = await work({
      labels: [],
      workspacePath: '/tmp/some/workspace',
      signal: AbortSignal.abort(),
    });

    expect(steps).toHaveLength(3);
    expect(outcome).toEqual({ status: 'succeeded', message: 'Run succeeded' });
    expect(written).toEqual([]);
  });

  it('ignores the session brief', async () => {
    const repair: SessionBrief = {
      kind: 'repair',
      previousFailure: 'Check "test" failed (exit 1)',
      failedCheck: { name: 'test', redactedOutputTail: 'FAIL' },
    };
    const first = await work({ labels: [] });
    const repaired = await work({ labels: [], brief: repair });

    expect(repaired.steps).toEqual(first.steps);
    expect(repaired.outcome).toEqual(first.outcome);
    expect(repaired.written).toEqual([]);
  });

  it(`fails the check when the ticket carries ${SIMULATED_FAIL_CHECK_LABEL}`, async () => {
    const { steps, outcome } = await work({ labels: [SIMULATED_FAIL_CHECK_LABEL] });

    expect(steps.at(-1)).toEqual({
      type: 'check_ran',
      message: 'Ran check pnpm test: failed',
      payload: { command: 'pnpm test', passed: false },
    });
    expect(outcome).toEqual({ status: 'failed', message: 'Run failed: check pnpm test failed' });
  });

  it('is given no network and no environment by the shared simulated input', () => {
    expect(SIMULATED_AGENT_INPUT.isolation).toStrictEqual(NO_NETWORK_ISOLATION);
  });
});
