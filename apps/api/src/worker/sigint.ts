// The window starts at the first signal and does not slide: a repeat inside it is the same
// Ctrl-C, one at or past it is a deliberate second one.
export const createSigintHandler = ({
  onFirst,
  onSecond,
  debounceMs,
  now,
}: {
  onFirst: () => void;
  onSecond: () => void;
  debounceMs: number;
  now: () => number;
}): (() => void) => {
  let firstAt: number | null = null;
  let secondCalled = false;

  return () => {
    const at = now();

    if (firstAt === null) {
      firstAt = at;
      onFirst();

      return;
    }

    if (secondCalled || at - firstAt < debounceMs) {
      return;
    }

    secondCalled = true;
    onSecond();
  };
};
