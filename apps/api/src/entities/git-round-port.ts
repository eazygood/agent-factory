import type { CallLimits } from './run-ports.ts';

// What a review round asks of git. Both take full object ids.
export type GitRoundPort = {
  // Where the two commits' histories last met. Rejects when they share none.
  mergeBase: (
    input: { dir: string; first: string; second: string } & CallLimits,
  ) => Promise<string>;
  // The patch that turns `base` into `head`, byte for byte, as applyPatch takes it. Rejects past
  // the export's size limit or when it is not UTF-8.
  diffPatch: (input: { dir: string; base: string; head: string } & CallLimits) => Promise<string>;
};
