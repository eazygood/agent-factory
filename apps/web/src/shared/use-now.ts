import { useEffect, useState } from 'react';

// Relative times must keep counting between polls, so the clock ticks on its own timer.
export const useNow = ({ intervalMs }: { intervalMs: number }) => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);

    return () => clearInterval(timer);
  }, [intervalMs]);

  return now;
};
