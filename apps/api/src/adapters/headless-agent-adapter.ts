import { randomUUID } from 'node:crypto';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import type { AgentOutcome, AgentStep, CodingAgent } from '../entities/coding-agent.ts';
import type {
  ContainerLine,
  RunContainer,
  RunContainerResult,
} from '../entities/container-runner.ts';
import {
  AGENT_IMAGE,
  AGENT_MAX_TURNS,
  AGENT_TIMEOUT_MS,
  STDERR_LOG_PREFIX,
} from '../entities/run-constants.ts';
import { buildAgentPrompt } from './agent-prompt.ts';
import { isMaxTurnsResult, parseStreamLine } from './claude-stream-parser.ts';

const CONTAINER_NAME_PREFIX = 'agent-factory-agent-';
const ALLOWED_TOOLS = 'Read,Glob,Grep,Edit,Write,Bash';
const DISALLOWED_TOOLS = 'WebFetch,WebSearch';
const NO_MCP_SERVERS = '{"mcpServers":{}}';

// Fixed text, never agent output: it goes onto the timeline.
const FINISHED: AgentOutcome = { status: 'succeeded', message: 'The agent finished' };
const LIMIT_REACHED: AgentOutcome = {
  status: 'failed',
  message: 'The agent hit its time or turn limit',
};
const STOPPED_WITH_ERROR: AgentOutcome = {
  status: 'failed',
  message: 'The agent stopped with an error',
};

const agentCommand = ({ prompt }: { prompt: string }): string[] => [
  'claude',
  '-p',
  prompt,
  '--output-format',
  'stream-json',
  '--verbose',
  '--max-turns',
  String(AGENT_MAX_TURNS),
  '--allowedTools',
  ALLOWED_TOOLS,
  '--disallowedTools',
  DISALLOWED_TOOLS,
  '--strict-mcp-config',
  '--mcp-config',
  NO_MCP_SERVERS,
  '--dangerously-skip-permissions',
];

const outcomeFor = ({
  result,
  maxTurnsReached,
}: {
  result: RunContainerResult;
  maxTurnsReached: boolean;
}): AgentOutcome => {
  if (result.exitCode === 0) {
    return FINISHED;
  }

  if (result.timedOut || (result.exitCode !== null && maxTurnsReached)) {
    return LIMIT_REACHED;
  }

  return STOPPED_WITH_ERROR;
};

// onLine is synchronous but reportStep is not, so steps are chained to keep their order. The
// first failure stops further steps and is kept to be rethrown once the container is done.
const createStepReporter = ({ reportStep }: { reportStep: (step: AgentStep) => Promise<void> }) => {
  // Wrapped, so a thrown value that is falsy still counts as a failure.
  let failure: { error: unknown } | null = null;
  let chain: Promise<void> = Promise.resolve();

  return {
    queue: ({ step }: { step: AgentStep }): void => {
      chain = chain.then(async () => {
        if (failure !== null) {
          return;
        }

        try {
          await reportStep(step);
        } catch (error: unknown) {
          failure = { error };
        }
      });
    },
    settled: (): Promise<void> => chain,
    throwFailure: (): void => {
      if (failure !== null) {
        throw failure.error;
      }
    },
  };
};

export const createHeadlessAgent = ({
  runContainer,
  apiKey,
}: {
  runContainer: RunContainer;
  apiKey: string;
}): CodingAgent => ({
  name: HEADLESS_AGENT_NAME,
  simulated: false,
  workTicket: async ({ ticket, workspacePath, signal, writeLog, reportStep }) => {
    if (workspacePath === null) {
      throw new Error('The headless agent needs a workspace');
    }

    const reporter = createStepReporter({ reportStep });
    let maxTurnsReached = false;

    const onLine = ({ stream, line }: ContainerLine): void => {
      writeLog(stream === 'stderr' ? `${STDERR_LOG_PREFIX}${line}` : line);

      if (stream !== 'stdout') {
        return;
      }

      maxTurnsReached ||= isMaxTurnsResult({ line });
      const step = parseStreamLine({ line });

      if (step) {
        reporter.queue({ step });
      }
    };

    let result: RunContainerResult;

    try {
      result = await runContainer({
        name: `${CONTAINER_NAME_PREFIX}${randomUUID()}`,
        image: AGENT_IMAGE,
        workspacePath,
        env: { ANTHROPIC_API_KEY: apiKey },
        command: agentCommand({ prompt: buildAgentPrompt({ ticket }) }),
        timeoutMs: AGENT_TIMEOUT_MS,
        signal,
        onLine,
      });
    } finally {
      // A queued step must finish before any error leaves, or it would run on unobserved.
      await reporter.settled();
    }

    reporter.throwFailure();

    return outcomeFor({ result, maxTurnsReached });
  },
});
