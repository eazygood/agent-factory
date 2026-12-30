import { describe, expect, it } from 'vitest';

import { buildAgentPrompt } from '../../src/adapters/agent-prompt.ts';
import {
  FIRST_SESSION_BRIEF,
  HEADLESS_AGENT_NAME,
  type SessionBrief,
} from '../../src/entities/coding-agent.ts';
import { EMPTY_CONVERSATION } from '../../src/entities/run-conversation.ts';
import { runAgent, stdout, ticket } from '../support/headless-agent-fixtures.ts';

const FINISHED = { status: 'succeeded', message: 'The agent finished' };
const LIMIT = { status: 'failed', message: 'The agent hit its time or turn limit' };
const ERRORED = { status: 'failed', message: 'The agent stopped with an error' };
const MAX_TURNS_RESULT = JSON.stringify({
  type: 'result',
  subtype: 'error_max_turns',
  is_error: true,
  result: 'AGENT-TEXT-sk-ant-leak',
});

describe('createHeadlessAgent identity', () => {
  it('is named by HEADLESS_AGENT_NAME and is not simulated', async () => {
    const { agent } = await runAgent({ container: {} });

    expect(agent).toMatchObject({ name: HEADLESS_AGENT_NAME, simulated: false });
  });
});

describe('createHeadlessAgent outcome', () => {
  it('succeeds with a fixed message on exit code 0', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: 0, timedOut: false, aborted: false } },
    });

    expect(outcome).toMatchObject(FINISHED);
  });

  it('fails with the limit message when the container timed out', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: 137, timedOut: true, aborted: false } },
    });

    expect(outcome).toEqual(LIMIT);
  });

  it('fails with the limit message when the container timed out and has no exit code', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: null, timedOut: true, aborted: false } },
    });

    expect(outcome).toEqual(LIMIT);
  });

  it('fails with the error message on any other non-zero exit code', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: 1, timedOut: false, aborted: false } },
    });

    expect(outcome).toEqual(ERRORED);
  });

  it('fails with the limit message on a non-zero exit when a result event says error_max_turns', async () => {
    const { outcome } = await runAgent({
      container: {
        lines: [stdout({ line: MAX_TURNS_RESULT })],
        result: { exitCode: 1, timedOut: false, aborted: false },
      },
    });

    expect(outcome).toEqual(LIMIT);
  });

  it('does not read error_max_turns from stderr or from a line that is not a result event', async () => {
    const { outcome } = await runAgent({
      container: {
        lines: [
          { stream: 'stderr', line: MAX_TURNS_RESULT },
          stdout({ line: JSON.stringify({ type: 'assistant', subtype: 'error_max_turns' }) }),
          stdout({ line: 'the agent said error_max_turns' }),
        ],
        result: { exitCode: 1, timedOut: false, aborted: false },
      },
    });

    expect(outcome).toEqual(ERRORED);
  });

  it('fails with the error message when there is no exit code', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: null, timedOut: false, aborted: false } },
    });

    expect(outcome).toEqual(ERRORED);
  });

  it('fails with the error message when the run was aborted', async () => {
    const { outcome } = await runAgent({
      container: { result: { exitCode: 137, timedOut: false, aborted: true } },
    });

    expect(outcome).toEqual(ERRORED);
  });

  it('never puts agent or stream text in the outcome', async () => {
    const { outcome } = await runAgent({
      container: {
        lines: [stdout({ line: MAX_TURNS_RESULT }), stdout({ line: 'AGENT-TEXT' })],
        result: { exitCode: 2, timedOut: false, aborted: false },
      },
    });

    expect(JSON.stringify(outcome)).not.toContain('AGENT-TEXT');
  });
});

describe('createHeadlessAgent session brief', () => {
  const repairBrief: SessionBrief = {
    kind: 'repair',
    previousFailure: 'Check "test" failed (exit 1)',
    failedCheck: { name: 'test', redactedOutputTail: 'FAIL src/map-limit.test.ts' },
  };

  it('builds the prompt it gives claude from the brief', async () => {
    const { runContainer } = await runAgent({ container: {}, brief: repairBrief });
    const prompt = runContainer.mock.calls[0]?.[0].stdin;

    expect(prompt).toBe(
      buildAgentPrompt({ ticket, brief: repairBrief, conversation: EMPTY_CONVERSATION }),
    );
    expect(prompt).toContain('FAIL src/map-limit.test.ts');
  });

  it('gives a first session the prompt built for the first session brief', async () => {
    const { runContainer } = await runAgent({ container: {} });
    const prompt = runContainer.mock.calls[0]?.[0].stdin;

    expect(prompt).toBe(
      buildAgentPrompt({ ticket, brief: FIRST_SESSION_BRIEF, conversation: EMPTY_CONVERSATION }),
    );
    expect(prompt).not.toContain('previous session');
  });

  it('puts the conversation in the prompt it gives claude', async () => {
    const conversation = {
      issueComments: [{ author: 'owner', body: 'Keep the order stable.' }],
      review: null,
      mergeConflictPaths: null,
    };
    const { runContainer } = await runAgent({ container: {}, conversation });
    const prompt = runContainer.mock.calls[0]?.[0].stdin;

    expect(prompt).toContain('Keep the order stable.');
  });
});

describe('createHeadlessAgent large prompt', () => {
  // Linux refuses a single argument over this many bytes (E2BIG).
  const ARGUMENT_MAX_BYTES = 131_072;

  it('gives a prompt over 131,072 bytes whole on stdin, not as an argument', async () => {
    const review = { body: 'ы'.repeat(70_000), lineComments: [], pullRequestComments: [] };
    const conversation = { issueComments: [], review, mergeConflictPaths: null };
    const { runContainer } = await runAgent({ container: {}, conversation });
    const input = runContainer.mock.calls[0]?.[0];

    expect(Buffer.byteLength(input?.stdin ?? '')).toBeGreaterThan(ARGUMENT_MAX_BYTES);
    expect(input?.stdin).toBe(
      buildAgentPrompt({ ticket, brief: FIRST_SESSION_BRIEF, conversation }),
    );
    expect(input?.command.join(' ')).not.toContain('ы');
    expect(input?.command.join(' ')).not.toContain(ticket.title);
  });
});
