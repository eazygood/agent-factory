import { describe, expect, it } from 'vitest';

import { createSimulatedAgent } from '../../src/adapters/simulated-agent-adapter.ts';
import { SIMULATED_FAIL_CHECK_LABEL, type AgentStep } from '../../src/entities/coding-agent.ts';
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
});

const work = async ({ labels }: { labels: string[] }) => {
  const steps: AgentStep[] = [];
  const agent = createSimulatedAgent({ stepDelayMs: 0 });
  const outcome = await agent.workTicket({
    ticket: ticketWith({ labels }),
    reportStep: (step) => {
      steps.push(step);

      return Promise.resolve();
    },
  });

  return { agent, steps, outcome };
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

  it(`fails the check when the ticket carries ${SIMULATED_FAIL_CHECK_LABEL}`, async () => {
    const { steps, outcome } = await work({ labels: [SIMULATED_FAIL_CHECK_LABEL] });

    expect(steps.at(-1)).toEqual({
      type: 'check_ran',
      message: 'Ran check pnpm test: failed',
      payload: { command: 'pnpm test', passed: false },
    });
    expect(outcome).toEqual({ status: 'failed', message: 'Run failed: check pnpm test failed' });
  });
});
