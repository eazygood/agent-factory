import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { runAgent, stdout } from '../support/headless-agent-fixtures.ts';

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

    expect(outcome).toEqual(FINISHED);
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
