import type { SessionReservation } from '../../../entities/budget.ts';
import type { AgentOutcome, CodingAgent, SessionBrief } from '../../../entities/coding-agent.ts';
import { addModelUsage, EMPTY_USAGE } from '../../../entities/model-usage.ts';
import type { ModelUsage } from '../../../entities/model-usage.ts';
import type { SessionClosed } from '../../../entities/run-ports.ts';
import type { Prepared, RunContext } from './context.ts';
import { markStarted, openAccess, saveFinalUsage, saveLiveUsage } from './agent-access.ts';
import { AGENT_ERROR_OUTCOME, callAgent } from './agent-call.ts';
import {
  budgetStopOf,
  reserveForSession,
  reserveStopOf,
  settleForSession,
  type BudgetStop,
} from './session-budget.ts';
import { createUsageSaver } from './usage-saver.ts';

// Null means the lease was lost: nothing more may be written. A budget result outranks the
// agent's own outcome, which is whatever an agent cut off from the model reported.
export type AgentPhaseResult =
  { kind: 'outcome'; outcome: AgentOutcome } | ({ kind: 'budget' } & BudgetStop) | null;

type ReservedSession = { reservation: SessionReservation; capUsd: number; sessionNumber: number };

// `final` is what the session cost, for the settle; null when it is not known.
type SessionEnd = { result: AgentPhaseResult; final: ModelUsage | null };

const outcomeResult = ({ outcome }: { outcome: AgentOutcome }): AgentPhaseResult => ({
  kind: 'outcome',
  outcome,
});

const endOf = ({
  outcome,
  closed,
  session,
}: {
  outcome: AgentOutcome;
  closed: SessionClosed | null;
  session: ReservedSession;
}): SessionEnd => {
  // A session whose close failed cannot say whether the proxy refused a call.
  const stop = closed && budgetStopOf({ ...session, closed });

  return {
    result: stop ? { kind: 'budget', ...stop } : outcomeResult({ outcome }),
    final: closed?.usage ?? null,
  };
};

const runReservedSession = async ({
  ctx,
  agent,
  prepared,
  brief,
  session,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
  brief: SessionBrief;
  session: ReservedSession;
}): Promise<SessionEnd> => {
  // What the run's earlier sessions summed to; known once this session's start has been written,
  // which is before the agent can make a call.
  let sessionBase: ModelUsage = EMPTY_USAGE;
  const saver = createUsageSaver({
    save: (usage) =>
      saveLiveUsage({ ctx, usage: addModelUsage({ base: sessionBase, session: usage }) }),
  });
  const access = openAccess({
    ctx,
    allowanceUsd: session.reservation.reservedUsd,
    onUsage: saver.offer,
  });

  // The agent never ran, so the session cost nothing.
  if (access === null) {
    return { result: outcomeResult({ outcome: AGENT_ERROR_OUTCOME }), final: EMPTY_USAGE };
  }

  for (const secret of access.secrets) {
    ctx.runLog.addSecret(secret);
  }

  const startedRun = await markStarted({ ctx, access });

  if (startedRun === null) {
    return { result: null, final: null };
  }

  sessionBase = startedRun.usage ?? EMPTY_USAGE;

  let outcome: AgentOutcome;
  let closed: SessionClosed | null;

  try {
    outcome = await callAgent({ ctx, agent, prepared, access, brief });
  } finally {
    closed = await saveFinalUsage({ ctx, drain: saver.drain, sessionBase });
  }

  return endOf({ outcome, closed, session });
};

// Reserves the session's allowance, runs the agent inside it and settles what it cost. The settle
// is in one `finally`, so every path after a reserve ends it once: a second one would charge the
// run and its repo twice.
export const runAgentPhase = async ({
  ctx,
  agent,
  prepared,
  brief,
  sessionNumber,
}: {
  ctx: RunContext;
  agent: CodingAgent;
  prepared: Prepared;
  brief: SessionBrief;
  sessionNumber: number;
}): Promise<AgentPhaseResult> => {
  const reserved = await reserveForSession({ ctx, sessionNumber });

  if (reserved.kind === 'lease_lost') {
    return null;
  }

  if (reserved.kind !== 'reserved') {
    return { kind: 'budget', ...reserveStopOf({ refused: reserved }) };
  }

  const { reservation, capUsd } = reserved;
  // Charged in full unless the session reports otherwise, so a throw can never charge nothing.
  let final: ModelUsage | null = null;

  try {
    const end = await runReservedSession({
      ctx,
      agent,
      prepared,
      brief,
      session: { reservation, capUsd, sessionNumber },
    });

    final = end.final;

    return end.result;
  } finally {
    await settleForSession({ ctx, reservation, final });
  }
};
