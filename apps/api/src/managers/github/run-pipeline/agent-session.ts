import type {
  AgentOutcome,
  CodingAgent,
  FailedCheck,
  SessionBrief,
} from '../../../entities/coding-agent.ts';
import { RUN_FAILURES, type RunFailureText } from '../../../entities/run-failures.ts';
import { runAgentPhase } from './agent-phase.ts';
import { recordFindings } from './check-findings.ts';
import { runChecks, type CheckReport } from './checks.ts';
import { findLeftoverMarkers } from './conflict-markers.ts';
import { halted, proceed, type Prepared, type RunContext, type Step } from './context.ts';
import { ensureGateAlive, withRefusedNote } from './gate-guard.ts';
import { couldNotClone, endRun } from './records.ts';
import { prepareCheckCheckout, prepareSessionCheckout } from './session-checkouts.ts';
import { stageKeptPatch, stagePatch } from './stage-patch.ts';

// The patch the checks passed on, the tree it makes on the base commit, and the check reports.
export type TestedChange = { patch: string; testedTree: string; reports: CheckReport[] };
// How one session ended short of ending the run: a tested change, or a failure with its patch, if any.
// a failure, a failed check among them. `patch` is what it exported, if anything.
export type SessionResult =
  | { kind: 'tested'; change: TestedChange }
  | { kind: 'explained' } // only a check fix run may find nothing to change
  | {
      kind: 'failed';
      failure: RunFailureText;
      failedCheck: FailedCheck | null;
      patch: string | null;
    };

export type SessionInput = { ctx: RunContext; agent: CodingAgent; prepared: Prepared };

// The only agent messages allowed onto the timeline and into the next prompt. The agent's own
// words, if it ever sent others, are not trusted to be free of secrets.
const KNOWN_AGENT_FAILURES: readonly RunFailureText[] = [
  RUN_FAILURES.agentLimit,
  RUN_FAILURES.agentError,
];

const agentFailure = ({ outcome }: { outcome: AgentOutcome }): RunFailureText =>
  KNOWN_AGENT_FAILURES.find((failure) => failure === outcome.message) ?? RUN_FAILURES.agentError;

const sessionFailed = ({
  failure,
  patch = null,
}: {
  failure: RunFailureText;
  patch?: string | null;
}): Step<SessionResult> => proceed({ kind: 'failed', failure, failedCheck: null, patch });

// What a time limit or a spent share cut short is kept for the retry, and only carried: it is
// checked and published only if a later session ends cleanly and exports its own patch.
const keepPatchForRetry = async ({
  ctx,
  prepared,
  failure,
}: {
  ctx: RunContext;
  prepared: Prepared;
  failure: RunFailureText;
}): Promise<Step<SessionResult>> => {
  const kept = await stageKeptPatch({ ctx, prepared });

  if (!kept.ok) {
    return kept;
  }

  return sessionFailed({ failure, patch: kept.value });
};

const unchanged = ({ ctx }: { ctx: RunContext }): Step<SessionResult> =>
  ctx.claim.run.fixesChecks
    ? proceed({ kind: 'explained' })
    : sessionFailed({ failure: RUN_FAILURES.nothingChanged });

// An aborted agent or container reports an ordinary error, which would hide the operator's stop.
export const stopped = ({ ctx }: { ctx: RunContext }) =>
  endRun({ ctx, message: RUN_FAILURES.stoppedByOperator });

// The checks run in their own checkout of base plus the patch, never in the session checkout, so
// what a session left untracked or ignored cannot pass or fail them.
const checkPatch = async ({
  ctx,
  prepared,
  patch,
}: SessionInput & { patch: string }): Promise<Step<SessionResult>> => {
  const tree = await prepareCheckCheckout({ ctx, prepared, patch });

  if (!tree.ok) {
    return tree;
  }

  // The code exactly as reviewed is no change, though its patch on the base is not blank.
  if (tree.value === prepared.reviewedTree) {
    return unchanged({ ctx });
  }

  const marked = await findLeftoverMarkers({ ctx, prepared, tree: tree.value });

  if (!marked.ok) {
    return couldNotClone({ ctx });
  }

  // Checks alone would miss a marker in a file they do not read.
  if (marked.value) {
    return sessionFailed({ failure: RUN_FAILURES.conflictMarkersLeft, patch });
  }

  const round = await runChecks({ ctx, checkoutPath: prepared.checkCheckoutPath });

  if (!round.ok) {
    return round;
  }

  if (round.value.passed) {
    const { reports } = round.value;

    return proceed({ kind: 'tested', change: { patch, testedTree: tree.value, reports } });
  }

  const { failure, failedCheck } = round.value;

  return proceed({ kind: 'failed', failure, failedCheck, patch });
};

// One agent session in a fresh checkout of base plus `previousPatch`, then its patch through the
// checks. A halt means the run ended or the lease is lost; a failed result goes to the next one.
export const runSession = async ({
  ctx,
  agent,
  prepared,
  brief,
  previousPatch,
  sessionNumber,
}: SessionInput & {
  brief: SessionBrief;
  previousPatch: string | null;
  sessionNumber: number;
}): Promise<Step<SessionResult>> => {
  const checkout = await prepareSessionCheckout({ ctx, prepared, previousPatch });

  if (!checkout.ok) {
    return checkout;
  }

  if (ctx.signal.aborted) {
    return stopped({ ctx });
  }

  const gate = await ensureGateAlive({ ctx });

  if (!gate.ok) {
    return gate;
  }

  const phase = await runAgentPhase({ ctx, agent, prepared, brief, sessionNumber });

  if (!phase) {
    return halted({ run: null });
  }

  if (ctx.signal.aborted) {
    return stopped({ ctx });
  }

  // Before the agent's outcome: an agent the proxy cut off reports an error that is not its own.
  // A session stopped by its share, with sessions left, goes on to the next one with its patch.
  if (phase.kind === 'budget') {
    return phase.endsRun
      ? endRun({ ctx, message: withRefusedNote({ ctx, message: phase.failure }) })
      : keepPatchForRetry({ ctx, prepared, failure: phase.failure });
  }

  const { outcome } = phase;

  if (outcome.status === 'failed') {
    const failure = agentFailure({ outcome });

    return failure === RUN_FAILURES.agentLimit
      ? keepPatchForRetry({ ctx, prepared, failure })
      : sessionFailed({ failure });
  }

  if (ctx.claim.run.fixesChecks && !(await recordFindings({ ctx, outcome }))) {
    return halted({ run: null });
  }

  const staged = await stagePatch({ ctx, prepared });

  if (!staged.ok) {
    return staged;
  }

  if (staged.value.kind === 'nothing-changed') {
    return unchanged({ ctx });
  }

  return checkPatch({ ctx, agent, prepared, patch: staged.value.patch });
};
