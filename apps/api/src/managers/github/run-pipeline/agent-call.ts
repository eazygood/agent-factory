import type { AgentOutcome, CodingAgent, SessionBrief } from '../../../entities/coding-agent.ts';
import { RUN_FAILURES } from '../../../entities/run-failures.ts';
import type { ModelAccessPort } from '../../../entities/run-ports.ts';
import { reportError, type Prepared, type RunContext } from './context.ts';
import { recordStep } from './records.ts';

export type ModelAccess = ReturnType<ModelAccessPort['open']>;

export const AGENT_ERROR_OUTCOME: AgentOutcome = {
  status: 'failed',
  message: RUN_FAILURES.agentError,
};

// One agent session in the session checkout. An agent that throws is an agent error: its text
// goes to the log only.
export const callAgent = async ({
  ctx,
  agent,
  prepared,
  access,
  brief,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
  access: ModelAccess;
  brief: SessionBrief;
}): Promise<AgentOutcome> => {
  try {
    return await agent.workTicket({
      ticket: ctx.claim.ticket,
      brief,
      conversation: prepared.conversation,
      workspacePath: prepared.sessionCheckoutPath,
      signal: ctx.signal,
      runId: ctx.claim.run.id,
      // The gate's variables come last: the model is reachable only through it.
      isolation: {
        network: ctx.gate.isolation.network,
        env: { ...access.env, ...ctx.gate.isolation.env },
      },
      controlPath: prepared.controlPath,
      writeLog: ctx.runLog.write,
      reportStep: async (step) => {
        await recordStep({ ctx, ...step, simulated: agent.simulated });
      },
    });
  } catch (error: unknown) {
    reportError({ ctx, what: 'agent', error });

    return AGENT_ERROR_OUTCOME;
  }
};
