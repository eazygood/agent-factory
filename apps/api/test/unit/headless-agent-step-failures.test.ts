import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import type { AgentStep } from '../../src/entities/coding-agent.ts';
import {
  READ_STEP,
  SLOW_STEP_MS,
  editLine,
  readLine,
  startAgent,
  stdout,
} from '../support/headless-agent-fixtures.ts';

describe('createHeadlessAgent when reportStep fails', () => {
  const failing =
    ({ failures, seen }: { failures: Error[]; seen: AgentStep[] }) =>
    (step: AgentStep) => {
      seen.push(step);
      const failure = failures[seen.length - 1];

      return failure ? Promise.reject(failure) : Promise.resolve();
    };

  it('rethrows the first error after the container exits, and skips later steps', async () => {
    const seen: AgentStep[] = [];
    const first = new Error('first failure');
    const later = new Error('second failure');
    const { work, written } = startAgent({
      container: {
        lines: [
          stdout({ line: readLine }),
          stdout({ line: editLine }),
          stdout({ line: readLine }),
          stdout({ line: 'last line' }),
        ],
      },
      reportStep: failing({ failures: [first, later], seen }),
    });

    await expect(work).rejects.toBe(first);
    expect(seen).toEqual([READ_STEP]);
    expect(written).toEqual([readLine, editLine, readLine, 'last line']);
  });

  it('keeps the container running to its end rather than stopping it', async () => {
    let containerFinished = false;
    const { work } = startAgent({
      container: {
        lines: [stdout({ line: readLine })],
        during: async () => {
          await sleep(SLOW_STEP_MS);
          containerFinished = true;
        },
      },
      reportStep: () => Promise.reject(new Error('cannot record')),
    });

    await expect(work).rejects.toThrow('cannot record');
    expect(containerFinished).toBe(true);
  });

  it('rethrows an error that arrives while the container is still producing lines', async () => {
    const seen: AgentStep[] = [];
    const failure = new Error('slow failure');
    const { work, written } = startAgent({
      container: {
        lines: [stdout({ line: readLine })],
        during: () => sleep(SLOW_STEP_MS),
      },
      reportStep: async (step) => {
        seen.push(step);
        await sleep(SLOW_STEP_MS / 2);
        throw failure;
      },
    });

    await expect(work).rejects.toBe(failure);
    expect(written).toEqual([readLine]);
  });

  it('prefers the container error when the container cannot start, after draining steps', async () => {
    const events: string[] = [];
    const { work } = startAgent({
      container: { lines: [stdout({ line: readLine })], reject: new Error('docker is missing') },
      reportStep: async () => {
        await sleep(SLOW_STEP_MS);
        events.push('step drained');
      },
    });

    await expect(work).rejects.toThrow('docker is missing');
    expect(events).toEqual(['step drained']);
  });
});
