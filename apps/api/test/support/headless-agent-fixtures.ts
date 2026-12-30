import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { onTestFinished, vi } from 'vitest';

import { EMPTY_CONVERSATION, type RunConversation } from '../../src/entities/run-conversation.ts';
import { createHeadlessAgent } from '../../src/adapters/headless-agent-adapter.ts';
import { FIRST_SESSION_BRIEF } from '../../src/entities/coding-agent.ts';
import type { AgentStep, SessionBrief } from '../../src/entities/coding-agent.ts';
import type {
  ContainerLine,
  RunContainer,
  RunContainerInput,
  RunContainerResult,
} from '../../src/entities/container-runner.ts';
import type { RunIsolation } from '../../src/entities/run-isolation.ts';
import type { Ticket } from '../../src/entities/ticket.ts';
import { CONTAINER_OWNER } from './container-fixtures.ts';

export const API_KEY = 'sk-ant-api03-headless-test-key';
export const WORKSPACE = '/tmp/agent-factory/run-1/claim-1/session';
export const AGENT_NETWORK = 'agent-factory-test-run-net';
export const RUN_ID = 1;

export const ticket: Ticket = {
  id: 1,
  repoId: 1,
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  body: 'The results come back in completion order.',
  labels: [],
  stage: 'in_progress',
  createdAt: new Date(),
  updatedAt: new Date(),
  hasMergeConflicts: false,
  hasFailedChecks: false,
  issueClosed: false,
};

export const EXITED_CLEANLY: RunContainerResult = { exitCode: 0, timedOut: false, aborted: false };

export const assistantToolUse = ({ name, path }: { name: string; path: string }): string =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name, input: { file_path: path } }] },
  });

export const SLOW_STEP_MS = 60;

export const READ_STEP: AgentStep = {
  type: 'file_inspected',
  message: 'Read src/map-limit.ts',
  payload: { source: 'agent_observed' },
};
export const EDIT_STEP: AgentStep = {
  type: 'edit_prepared',
  message: 'Edit src/map-limit.ts',
  payload: { source: 'agent_observed' },
};

export const readLine = assistantToolUse({ name: 'Read', path: 'src/map-limit.ts' });
export const editLine = assistantToolUse({ name: 'Edit', path: 'src/map-limit.ts' });
export const bashLine = assistantToolUse({ name: 'Bash', path: 'ignored' });

export type ContainerScript = {
  lines?: ContainerLine[];
  result?: RunContainerResult;
  reject?: Error;
  // Runs before the result, with the input, for tests that look at what the container was given.
  during?: (input: RunContainerInput) => Promise<void> | void;
};

// A runContainer that plays back the given lines synchronously, as the real one does from a data event.
export const scriptedContainer = ({
  lines = [],
  result = EXITED_CLEANLY,
  reject,
  during,
}: ContainerScript) =>
  vi.fn<RunContainer>(async (input) => {
    for (const line of lines) {
      input.onLine(line);
    }

    await during?.(input);

    if (reject) {
      throw reject;
    }

    return result;
  });

export const stdout = ({ line }: { line: string }): ContainerLine => ({ stream: 'stdout', line });
export const stderr = ({ line }: { line: string }): ContainerLine => ({ stream: 'stderr', line });

// The agent writes its alive counter here, so it has to be a real directory.
export const makeControlDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'headless-control-'));

  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  return dir;
};

type StartInput = {
  container: ContainerScript;
  reportStep?: (step: AgentStep) => Promise<void>;
  workspacePath?: string | null;
  controlPath?: string | null;
  signal?: AbortSignal;
  isolation?: RunIsolation;
  brief?: SessionBrief;
  conversation?: RunConversation;
};

// Starts the agent and hands back its pending result, for tests that expect it to reject.
export const startAgent = ({
  container,
  reportStep = () => Promise.resolve(),
  workspacePath = WORKSPACE,
  controlPath = makeControlDir(),
  signal = new AbortController().signal,
  isolation = { network: AGENT_NETWORK, env: { ANTHROPIC_API_KEY: API_KEY } },
  brief = FIRST_SESSION_BRIEF,
  conversation = EMPTY_CONVERSATION,
}: StartInput) => {
  const runContainer = scriptedContainer(container);
  const written: string[] = [];
  const agent = createHeadlessAgent({ runContainer, ...CONTAINER_OWNER });
  const work = agent.workTicket({
    ticket,
    brief,
    workspacePath,
    signal,
    conversation,
    runId: RUN_ID,
    isolation,
    controlPath,
    writeLog: (line) => {
      written.push(line);
    },
    reportStep,
  });

  return { work, written, runContainer, agent, controlPath };
};

export const runAgent = async (input: StartInput) => {
  const started = startAgent(input);

  return { ...started, outcome: await started.work };
};
