import type { Ticket } from './ticket.ts';

export const SIMULATED_AGENT_NAME = 'simulated';
export const HEADLESS_AGENT_NAME = 'claude-headless';
export const SIMULATED_FAIL_CHECK_LABEL = 'simulate:fail-check';

export type AgentStep = {
  type: 'file_inspected' | 'edit_prepared' | 'check_ran';
  message: string;
  payload: Record<string, unknown> | null;
};

export type AgentOutcome = { status: 'succeeded' | 'failed'; message: string };

export type CodingAgent = {
  name: string;
  simulated: boolean;
  workTicket: (input: {
    ticket: Ticket;
    // Null for an agent that works without a checkout (the simulated one).
    workspacePath: string | null;
    signal: AbortSignal;
    writeLog: (line: string) => void;
    reportStep: (step: AgentStep) => Promise<void>;
  }) => Promise<AgentOutcome>;
};
