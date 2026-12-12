import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import type { AgentStep } from '../../src/entities/coding-agent.ts';
import {
  EDIT_STEP,
  READ_STEP,
  SLOW_STEP_MS,
  bashLine,
  editLine,
  readLine,
  runAgent,
  stderr,
  stdout,
} from '../support/headless-agent-fixtures.ts';

describe('createHeadlessAgent steps and log', () => {
  it('reports each parsed step, in order, and nothing for other lines', async () => {
    const steps: AgentStep[] = [];

    await runAgent({
      container: {
        lines: [
          stdout({ line: '{"type":"system","subtype":"init"}' }),
          stdout({ line: readLine }),
          stdout({ line: bashLine }),
          stdout({ line: 'not json at all' }),
          stdout({ line: editLine }),
        ],
      },
      reportStep: (step) => {
        steps.push(step);

        return Promise.resolve();
      },
    });

    expect(steps).toEqual([READ_STEP, EDIT_STEP]);
  });

  it('does not read steps from stderr', async () => {
    const steps: AgentStep[] = [];

    await runAgent({
      container: { lines: [stderr({ line: readLine })] },
      reportStep: (step) => {
        steps.push(step);

        return Promise.resolve();
      },
    });

    expect(steps).toEqual([]);
  });

  it('writes every raw line of both streams to the log, marking stderr', async () => {
    const { written } = await runAgent({
      container: {
        lines: [
          stdout({ line: readLine }),
          stderr({ line: 'npm warn something' }),
          stdout({ line: 'plain text' }),
          stdout({ line: '' }),
        ],
      },
    });

    expect(written).toEqual([readLine, '[stderr] npm warn something', 'plain text', '']);
  });

  it('logs lines the parser ignores and lines that are not JSON', async () => {
    const { written } = await runAgent({
      container: { lines: [stdout({ line: bashLine }), stdout({ line: '{broken' })] },
    });

    expect(written).toEqual([bashLine, '{broken']);
  });

  it('waits for a slow reportStep before the next one starts, so steps keep their order', async () => {
    const events: string[] = [];

    await runAgent({
      container: { lines: [stdout({ line: readLine }), stdout({ line: editLine })] },
      reportStep: async (step) => {
        events.push(`start ${step.type}`);
        await sleep(step.type === 'file_inspected' ? SLOW_STEP_MS : 0);
        events.push(`end ${step.type}`);
      },
    });

    expect(events).toEqual([
      'start file_inspected',
      'end file_inspected',
      'start edit_prepared',
      'end edit_prepared',
    ]);
  });

  it('has reported every step by the time it returns', async () => {
    let reported = 0;

    await runAgent({
      container: { lines: [stdout({ line: readLine }), stdout({ line: editLine })] },
      reportStep: async () => {
        await sleep(SLOW_STEP_MS);
        reported += 1;
      },
    });

    expect(reported).toBe(2);
  });
});
