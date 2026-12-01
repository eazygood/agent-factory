import { setTimeout as sleep } from 'node:timers/promises';

import { SIMULATED_AGENT_NAME, SIMULATED_FAIL_CHECK_LABEL } from '../entities/coding-agent.ts';
import type { AgentStep, CodingAgent } from '../entities/coding-agent.ts';

const INSPECTED_PATH = 'src/map-limit.ts';
const FILES_CHANGED = 2;
const CHECK_COMMAND = 'pnpm test';

const checkStep = ({ passed }: { passed: boolean }): AgentStep => ({
  type: 'check_ran',
  message: `Ran check ${CHECK_COMMAND}: ${passed ? 'passed' : 'failed'}`,
  payload: { command: CHECK_COMMAND, passed },
});

export const createSimulatedAgent = ({ stepDelayMs }: { stepDelayMs: number }): CodingAgent => ({
  name: SIMULATED_AGENT_NAME,
  simulated: true,
  workTicket: async ({ ticket, reportStep }) => {
    const passed = !ticket.labels.includes(SIMULATED_FAIL_CHECK_LABEL);
    const steps: AgentStep[] = [
      {
        type: 'file_inspected',
        message: `Inspected ${INSPECTED_PATH}`,
        payload: { path: INSPECTED_PATH },
      },
      {
        type: 'edit_prepared',
        message: `Prepared edit: ${FILES_CHANGED} files changed`,
        payload: { filesChanged: FILES_CHANGED },
      },
      checkStep({ passed }),
    ];

    for (const step of steps) {
      await sleep(stepDelayMs);
      await reportStep(step);
    }

    return passed
      ? { status: 'succeeded', message: 'Run succeeded' }
      : { status: 'failed', message: `Run failed: check ${CHECK_COMMAND} failed` };
  },
});
