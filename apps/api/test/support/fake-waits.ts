import type { WaitBeforeNextAttempt } from '../../src/managers/github/run-pipeline/context.ts';

// Resolves at once, so a test never waits out a backoff; `delays` is what the pipeline asked for.
export const recordingWaits = () => {
  const delays: number[] = [];
  const waitBeforeNextAttempt: WaitBeforeNextAttempt = ({ delayMs }) => {
    delays.push(delayMs);

    return Promise.resolve();
  };

  return { delays, waitBeforeNextAttempt };
};

export const instantWait: WaitBeforeNextAttempt = () => Promise.resolve();
