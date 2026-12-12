import { describe, expect, it, vi } from 'vitest';

import { createSigintHandler } from '../../src/worker/sigint.ts';

const DEBOUNCE_MS = 1_000;

const setup = () => {
  const onFirst = vi.fn();
  const onSecond = vi.fn();
  let clock = 0;
  const handler = createSigintHandler({
    onFirst,
    onSecond,
    debounceMs: DEBOUNCE_MS,
    now: () => clock,
  });
  const signalAt = ({ ms }: { ms: number }) => {
    clock = ms;
    handler();
  };

  return { onFirst, onSecond, signalAt };
};

describe('createSigintHandler', () => {
  it('calls onFirst on the first signal', () => {
    const { onFirst, onSecond, signalAt } = setup();

    signalAt({ ms: 0 });

    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).not.toHaveBeenCalled();
  });

  it('counts the two SIGINTs one Ctrl-C delivers under pnpm as one', () => {
    const { onFirst, onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: 50 });

    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).not.toHaveBeenCalled();
  });

  it('calls onSecond for a signal well after the debounce window', () => {
    const { onFirst, onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: 1_200 });

    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).toHaveBeenCalledOnce();
  });

  it('counts a signal exactly debounceMs after the first as the second', () => {
    const { onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: DEBOUNCE_MS });

    expect(onSecond).toHaveBeenCalledOnce();
  });

  it('ignores a signal one millisecond inside the window', () => {
    const { onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: DEBOUNCE_MS - 1 });

    expect(onSecond).not.toHaveBeenCalled();
  });

  it('calls only onFirst for three rapid signals', () => {
    const { onFirst, onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: 10 });
    signalAt({ ms: 20 });

    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).not.toHaveBeenCalled();
  });

  it('measures the window from the first signal, not from the last one ignored', () => {
    const { onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: 600 });
    signalAt({ ms: 1_100 });

    expect(onSecond).toHaveBeenCalledOnce();
  });

  it('calls onSecond once however many signals follow it', () => {
    const { onFirst, onSecond, signalAt } = setup();

    signalAt({ ms: 0 });
    signalAt({ ms: 2_000 });
    signalAt({ ms: 2_010 });
    signalAt({ ms: 5_000 });

    expect(onFirst).toHaveBeenCalledOnce();
    expect(onSecond).toHaveBeenCalledOnce();
  });
});
