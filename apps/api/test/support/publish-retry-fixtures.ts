import { PULL_REQUEST } from './fake-run-ports.ts';

export const BACKOFF_MS = [5_000, 20_000];
export const FAILURE_TEXT = 'connection reset by the push';

export const rejecting = () => Promise.reject(new Error(FAILURE_TEXT));

// Rejects its first `times` calls, then resolves: a flaky push or review request.
export const failing = ({ times }: { times: number }) => {
  let calls = 0;

  return () => {
    calls += 1;

    return calls <= times ? rejecting() : Promise.resolve();
  };
};

export const failingToOpen = ({ times }: { times: number }) => {
  let calls = 0;

  return () => {
    calls += 1;

    return calls <= times ? rejecting() : Promise.resolve(PULL_REQUEST);
  };
};
