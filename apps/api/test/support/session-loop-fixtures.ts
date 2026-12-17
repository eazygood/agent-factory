import type { AgentOutcome, CodingAgent, SessionBrief } from '../../src/entities/coding-agent.ts';
import type { CheckResult, SandboxPort } from '../../src/entities/run-ports.ts';
import { headlessAgent } from './github-run-fixtures.ts';
import { EDIT_PATCH } from './run-patch-fixtures.ts';

const AGENT_SUCCEEDED: AgentOutcome = { status: 'succeeded', message: 'Agent finished' };
const CHECK_PASSED: CheckResult = { exitCode: 0, timedOut: false, rawOutputTail: '' };

export const checkFailing = ({
  rawOutputTail = '',
}: { rawOutputTail?: string } = {}): CheckResult => ({
  exitCode: 1,
  timedOut: false,
  rawOutputTail,
});

// An agent that keeps every brief it was given; once `outcomes` runs out it succeeds.
export const briefRecordingAgent = ({
  outcomes = [],
  during = () => undefined,
}: {
  outcomes?: AgentOutcome[];
  during?: (input: { sessionIndex: number; workspacePath: string | null }) => Promise<void> | void;
} = {}): { agent: CodingAgent; briefs: SessionBrief[] } => {
  const briefs: SessionBrief[] = [];
  const remaining = [...outcomes];
  const agent = headlessAgent({
    workTicket: async ({ brief, workspacePath }) => {
      briefs.push(brief);
      await during({ sessionIndex: briefs.length - 1, workspacePath });

      return remaining.shift() ?? AGENT_SUCCEEDED;
    },
  });

  return { agent, briefs };
};

// Check results in the order the sandbox runs them; once `results` runs out every check passes.
export const checksReturning = ({
  results,
}: {
  results: CheckResult[];
}): Pick<SandboxPort, 'runCheck'> => {
  const remaining = [...results];

  return { runCheck: () => Promise.resolve(remaining.shift() ?? CHECK_PASSED) };
};

// Patches in the order the sandbox exports them; once `patches` runs out it exports EDIT_PATCH.
export const patchesExported = ({
  patches,
}: {
  patches: string[];
}): Pick<SandboxPort, 'exportPatch'> => {
  const remaining = [...patches];

  return { exportPatch: () => Promise.resolve(remaining.shift() ?? EDIT_PATCH) };
};

export const messagesOf = ({
  events,
  type,
}: {
  events: { type: string; message: string }[];
  type: string;
}): string[] => events.filter((event) => event.type === type).map(({ message }) => message);
