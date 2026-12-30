import { randomUUID } from 'node:crypto';

import { HEADLESS_AGENT_NAME } from '../entities/coding-agent.ts';
import type { AgentOutcome, AgentStep, CodingAgent } from '../entities/coding-agent.ts';
import { CONTAINER_NAME_PREFIXES, containerLabels } from '../entities/container-labels.ts';
import type {
  ContainerLine,
  RunContainer,
  RunContainerResult,
} from '../entities/container-runner.ts';
import {
  AGENT_CONTROL_MOUNT,
  AGENT_IMAGE,
  AGENT_MAX_TURNS,
  AGENT_TIMEOUT_MS,
  ALIVE_FILE_NAME,
  MILLISECONDS_PER_SECOND,
  STDERR_LOG_PREFIX,
  WATCHDOG_HARD_LIMIT_MARGIN_MS,
  WATCHDOG_STALE_SECONDS,
} from '../entities/run-constants.ts';
import { buildAgentPrompt } from './agent-prompt.ts';
import { startAliveWriter } from './alive-writer.ts';
import { isMaxTurnsResult, parseResultText, parseStreamLine } from './claude-stream-parser.ts';

const ALLOWED_TOOLS = 'Read,Glob,Grep,Edit,Write,Bash';
const DISALLOWED_TOOLS = 'WebFetch,WebSearch';
const NO_MCP_SERVERS = '{"mcpServers":{}}';
// Installed in the agent image by docker/agent.Dockerfile.
const WATCHDOG_COMMAND = 'agent-watchdog';
const ALIVE_FILE_IN_CONTAINER = `${AGENT_CONTROL_MOUNT}/${ALIVE_FILE_NAME}`;
// The watchdog rejects a decimal, so a timeout that is not a whole number of seconds rounds up.
const WATCHDOG_HARD_LIMIT_SECONDS = Math.ceil(
  (AGENT_TIMEOUT_MS + WATCHDOG_HARD_LIMIT_MARGIN_MS) / MILLISECONDS_PER_SECOND,
);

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

// The prompt is not here: Linux caps one argument at 128 KiB, so `claude -p` reads it from stdin.
const AGENT_COMMAND = [
  WATCHDOG_COMMAND,
  String(WATCHDOG_STALE_SECONDS),
  String(WATCHDOG_HARD_LIMIT_SECONDS),
  ALIVE_FILE_IN_CONTAINER,
  '--',
  'claude',
  '-p',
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
  instanceId,
  workerId,
}: {
  runContainer: RunContainer;
  instanceId: string;
  workerId: string;
}): CodingAgent => ({
  name: HEADLESS_AGENT_NAME,
  simulated: false,
  workTicket: async (input) => {
    const { runId, ticket, brief, conversation, workspacePath, controlPath } = input;
    const { signal, writeLog, reportStep } = input;

    if (workspacePath === null) {
      throw new Error('The headless agent needs a workspace');
    }

    if (controlPath === null) {
      throw new Error('The headless agent needs a control directory');
    }

    const reporter = createStepReporter({ reportStep });
    let maxTurnsReached = false;
    let finalMessage: string | null = null;

    const onLine = ({ stream, line }: ContainerLine): void => {
      writeLog(stream === 'stderr' ? `${STDERR_LOG_PREFIX}${line}` : line);

      if (stream !== 'stdout') {
        return;
      }

      maxTurnsReached ||= isMaxTurnsResult({ line });
      finalMessage = parseResultText({ line }) ?? finalMessage;
      const step = parseStreamLine({ line });

      if (step) {
        reporter.queue({ step });
      }
    };

    let result: RunContainerResult;
    // Ticking before the container starts: its watchdog must find a counter from its first look.
    const aliveWriter = startAliveWriter({
      dir: controlPath,
      // Fixed text and the error code only: an error's message carries the path.
      onError: ({ code }) => {
        writeLog(`Could not write the alive counter (${code}); the watchdog may stop the agent`);
      },
    });

    try {
      result = await runContainer({
        name: `${CONTAINER_NAME_PREFIXES.agent}${randomUUID()}`,
        image: AGENT_IMAGE,
        workspacePath,
        labels: containerLabels({ instanceId, workerId, runId }),
        mounts: [{ hostPath: controlPath, containerPath: AGENT_CONTROL_MOUNT, readOnly: true }],
        network: input.isolation.network,
        env: input.isolation.env,
        command: AGENT_COMMAND,
        stdin: buildAgentPrompt({ ticket, brief, conversation }),
        timeoutMs: AGENT_TIMEOUT_MS,
        signal,
        onLine,
      });
    } finally {
      await aliveWriter.stop();
      // A queued step must finish before any error leaves, or it would run on unobserved.
      await reporter.settled();
    }

    reporter.throwFailure();

    const outcome = outcomeFor({ result, maxTurnsReached });

    return outcome.status === 'succeeded' ? { ...outcome, explanation: finalMessage } : outcome;
  },
});
