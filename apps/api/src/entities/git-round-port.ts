import type { CallLimits } from './run-ports.ts';

// A line of a file in a tree or commit, as git stores it, without its "\n".
export type MatchingLine = { path: string; line: string };

export type MergedCommits = {
  // The merged tree, conflicted files included.
  tree: string;
  conflictPaths: string[];
  // Some conflict is not fully shown by markers in the tree (binary, delete, rename, file mode,
  // one git lists no path for), so editing the markers cannot resolve the merge.
  needsHandResolution: boolean;
};

// What a review round or a conflict run asks of git. All take full object ids.
export type GitRoundPort = {
  // Where the two commits' histories last met. Rejects when they share none.
  mergeBase: (
    input: { dir: string; first: string; second: string } & CallLimits,
  ) => Promise<string>;
  // The patch that turns `base` into `head`, byte for byte, as applyPatch takes it. Rejects past
  // the export's size limit or when it is not UTF-8.
  diffPatch: (input: { dir: string; base: string; head: string } & CallLimits) => Promise<string>;
  // Every line of every file that matches the extended regular expression, binary files and ones
  // .gitattributes marks as such included.
  matchingLines: (
    input: { dir: string; treeish: string; pattern: string } & CallLimits,
  ) => Promise<MatchingLine[]>;
  // Merges two commits without touching the working tree. Rejects when either is not a commit or
  // they share no history.
  mergeCommits: (
    input: { dir: string; ours: string; theirs: string } & CallLimits,
  ) => Promise<MergedCommits>;
};
