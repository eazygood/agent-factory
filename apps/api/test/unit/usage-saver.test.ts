import { describe, expect, it } from 'vitest';

import { EMPTY_USAGE, type ModelUsage } from '../../src/entities/model-usage.ts';
import { createUsageSaver } from '../../src/managers/github/run-pipeline/usage-saver.ts';

const usageWith = ({ modelCalls }: { modelCalls: number }): ModelUsage => ({
  ...EMPTY_USAGE,
  modelCalls,
});

// A save the test settles by hand, so it can say what happens while one is in flight.
const controlledSaves = () => {
  const started: ModelUsage[] = [];
  const settles: { resolve: () => void; reject: (error: Error) => void }[] = [];
  let inFlight = 0;
  let mostInFlight = 0;

  const save = (usage: ModelUsage): Promise<void> => {
    started.push(usage);
    inFlight += 1;
    mostInFlight = Math.max(mostInFlight, inFlight);

    return new Promise<void>((resolve, reject) => {
      settles.push({
        resolve: () => {
          inFlight -= 1;
          resolve();
        },
        reject: (error) => {
          inFlight -= 1;
          reject(error);
        },
      });
    });
  };

  return { save, started, settles, mostInFlight: () => mostInFlight };
};

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('createUsageSaver', () => {
  it('saves the latest totals, never two at once', async () => {
    const saves = controlledSaves();
    const saver = createUsageSaver({ save: saves.save });

    saver.offer(usageWith({ modelCalls: 1 }));
    saver.offer(usageWith({ modelCalls: 2 }));
    await tick();

    expect(saves.started).toEqual([usageWith({ modelCalls: 1 })]);

    saves.settles[0]!.resolve();
    await tick();
    saves.settles[1]!.resolve();
    await saver.drain();

    expect(saves.started).toEqual([usageWith({ modelCalls: 1 }), usageWith({ modelCalls: 2 })]);
    expect(saves.mostInFlight()).toBe(1);
  });

  it('merges offers made while a save is in flight into one next save', async () => {
    const saves = controlledSaves();
    const saver = createUsageSaver({ save: saves.save });

    saver.offer(usageWith({ modelCalls: 1 }));
    saver.offer(usageWith({ modelCalls: 2 }));
    saver.offer(usageWith({ modelCalls: 3 }));
    saver.offer(usageWith({ modelCalls: 4 }));
    saves.settles[0]!.resolve();
    await tick();
    saves.settles[1]!.resolve();
    await saver.drain();

    expect(saves.started).toEqual([usageWith({ modelCalls: 1 }), usageWith({ modelCalls: 4 })]);
  });

  it('drain resolves after the last save', async () => {
    const saves = controlledSaves();
    const saver = createUsageSaver({ save: saves.save });
    let drained = false;

    saver.offer(usageWith({ modelCalls: 1 }));
    saver.offer(usageWith({ modelCalls: 2 }));

    const draining = saver.drain().then(() => {
      drained = true;
    });

    saves.settles[0]!.resolve();
    await tick();

    expect(drained).toBe(false);

    saves.settles[1]!.resolve();
    await draining;

    expect(drained).toBe(true);
    expect(saves.started).toHaveLength(2);
  });

  it('resolves a drain at once when nothing was offered', async () => {
    const saves = controlledSaves();
    const saver = createUsageSaver({ save: saves.save });

    await saver.drain();

    expect(saves.started).toEqual([]);
  });

  it('a rejected save does not stop later saves', async () => {
    const saves = controlledSaves();
    const saver = createUsageSaver({ save: saves.save });

    saver.offer(usageWith({ modelCalls: 1 }));
    saver.offer(usageWith({ modelCalls: 2 }));
    saves.settles[0]!.reject(new Error('database went away'));
    await tick();
    saves.settles[1]!.resolve();
    await saver.drain();

    saver.offer(usageWith({ modelCalls: 3 }));
    await tick();
    saves.settles[2]!.resolve();
    await saver.drain();

    expect(saves.started).toEqual([
      usageWith({ modelCalls: 1 }),
      usageWith({ modelCalls: 2 }),
      usageWith({ modelCalls: 3 }),
    ]);
  });
});
