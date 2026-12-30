import { EMPTY_CONVERSATION, type RunConversation } from './run-conversation.ts';
import type { RunFailureText } from './run-failures.ts';
import { NO_NETWORK_ISOLATION, type RunIsolation } from './run-isolation.ts';
import type { Ticket } from './ticket.ts';

export const SIMULATED_AGENT_NAME = 'simulated';
export const HEADLESS_AGENT_NAME = 'claude-headless';
export const SIMULATED_FAIL_CHECK_LABEL = 'simulate:fail-check';

export type AgentStep = {
  type: 'file_inspected' | 'edit_prepared' | 'check_ran';
  message: string;
  payload: Record<string, unknown> | null;
};

// `explanation` is the agent's own final message: untrusted, only for a check fix run, and never for the timeline.
export type AgentOutcome = {
  status: 'succeeded' | 'failed';
  message: string;
  explanation?: string | null;
};

// `redactedOutputTail` is the check's `rawOutputTail`, redacted by the pipeline before it is put here.
export type FailedCheck = { name: string; redactedOutputTail: string };

// What a session is told besides the issue. `previousFailure` is a RunFailureText, never agent or
// check text. `failedCheck.redactedOutputTail` is untrusted, and the prompt wraps it.
export type SessionBrief =
  | { kind: 'first' | 'restart'; previousFailure: null; failedCheck: null }
  | { kind: 'retry'; previousFailure: RunFailureText; failedCheck: null }
  | { kind: 'repair'; previousFailure: RunFailureText; failedCheck: FailedCheck };

export const FIRST_SESSION_BRIEF: SessionBrief = {
  kind: 'first',
  previousFailure: null,
  failedCheck: null,
};

// The simulated agent has no checkout, cannot be stopped, writes no log and is always on its
// first session, so it gets inert stand-ins.
export const SIMULATED_AGENT_INPUT = {
  brief: FIRST_SESSION_BRIEF,
  conversation: EMPTY_CONVERSATION,
  workspacePath: null,
  signal: new AbortController().signal,
  isolation: NO_NETWORK_ISOLATION,
  controlPath: null,
  writeLog: (): void => undefined,
};

export type CodingAgent = {
  name: string;
  simulated: boolean;
  workTicket: (input: {
    ticket: Ticket;
    brief: SessionBrief;
    // Comment text from GitHub, untrusted.
    conversation: RunConversation;
    // Null for an agent that works without a checkout (the simulated one).
    workspacePath: string | null;
    signal: AbortSignal;
    runId: number;
    // The network the agent's container joins and the env it is given to reach its model.
    isolation: RunIsolation;
    // Where the run's control files live, outside the checkout. Null without a workspace.
    controlPath: string | null;
    writeLog: (line: string) => void;
    reportStep: (step: AgentStep) => Promise<void>;
  }) => Promise<AgentOutcome>;
};
