import { isUtf8 } from 'node:buffer';

import type { GitRoundPort } from '../../entities/git-round-port.ts';
import { EXPORT_PATCH_MAX_BYTES } from '../../entities/run-constants.ts';
import { assertObjectId, localLimits } from './git-call-inputs.ts';
import type { GitRunner } from './git-runner.ts';
import { canHoldMarkers, parseMergeTree } from './merge-tree-output.ts';

// No driver the repository names may run or rewrite the text, and a .gitmodules "ignore" must not
// drop a change. A rename stays a deletion plus an addition.
const PATCH_ARGS = [
  '--binary',
  '--full-index',
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
  '--ignore-submodules=none',
];
const NOT_UTF8_MESSAGE = 'The patch is not valid UTF-8';
// merge-tree's status for "merged, with conflicts" and grep's for "no match". merge-tree also
// exits 1 for an unknown commit, but then prints no tree id.
const ANSWERED_NO = 1;
const NO_MERGE_MESSAGE = 'git merge-tree failed: the commits could not be merged';
const NUL = '\0';

const nulFields = (output: string): string[] => output.split(NUL).slice(0, -1);

export const createRoundOperations = ({ git }: { git: GitRunner }): GitRoundPort => ({
  mergeBase: async ({ dir, first, second, ...limits }) => {
    assertObjectId({ objectId: first });
    assertObjectId({ objectId: second });

    const commit = await git({
      subcommand: 'merge-base',
      args: [first, second],
      cwd: dir,
      ...localLimits(limits),
    });

    return commit.trim();
  },
  diffPatch: async ({ dir, base, head, ...limits }) => {
    assertObjectId({ objectId: base });
    assertObjectId({ objectId: head });

    // Never trimmed: a trimmed patch does not apply.
    const output = await git({
      subcommand: 'diff',
      args: [...PATCH_ARGS, base, head, '--'],
      cwd: dir,
      encoding: 'latin1',
      maxOutputBytes: EXPORT_PATCH_MAX_BYTES,
      ...localLimits(limits),
    });
    const bytes = Buffer.from(output, 'latin1');

    if (!isUtf8(bytes)) {
      throw new Error(NOT_UTF8_MESSAGE);
    }

    return bytes.toString('utf8');
  },
  matchingLines: async ({ dir, treeish, pattern, ...limits }) => {
    assertObjectId({ objectId: treeish });

    // No pathspec: no path from the repository is ever passed to git.
    const output = await git({
      subcommand: 'grep',
      args: ['-a', '-z', '-E', '-e', pattern, treeish, '--'],
      cwd: dir,
      okExitCodes: [ANSWERED_NO],
      ...localLimits(limits),
    });

    // Each match is "<treeish>:<path>\0<line>\n", and a path may itself hold a newline.
    return [...output.matchAll(/([^\0]*)\0([^\n]*)\n/g)].map(([, name = '', line = '']) => ({
      path: name.slice(treeish.length + 1),
      line,
    }));
  },
  mergeCommits: async ({ dir, ours, theirs, ...limits }) => {
    assertObjectId({ objectId: ours });
    assertObjectId({ objectId: theirs });

    // latin1 until the comparison is done: as UTF-8, two different names can decode alike.
    const run = { cwd: dir, encoding: 'latin1' as const, okExitCodes: [ANSWERED_NO] };
    let conflicted = false;
    const output = await git({
      subcommand: 'merge-tree',
      args: ['--write-tree', '-z', ours, theirs],
      onOkExit: () => {
        conflicted = true;
      },
      ...run,
      ...localLimits(limits),
    });
    const { tree, conflicts, hasUnmarkableConflict } = parseMergeTree({ output });

    if (tree === '') {
      throw new Error(NO_MERGE_MESSAGE);
    }

    assertObjectId({ objectId: tree });

    // Searches the whole tree, so no path from the repository is ever passed to git.
    const found =
      conflicts.size === 0
        ? ''
        : await git({
            subcommand: 'grep',
            args: ['-I', '-l', '-z', '--fixed-strings', '-e', `<<<<<<< ${ours}`, tree, '--'],
            ...run,
            ...localLimits(limits),
          });
    const markedPaths = new Set(nulFields(found).map((name) => name.slice(tree.length + 1)));
    const allMarked = [...conflicts].every(
      ([path, stages]) => canHoldMarkers({ stages }) && markedPaths.has(path),
    );

    return {
      tree,
      conflictPaths: [...conflicts.keys()].map((path) =>
        Buffer.from(path, 'latin1').toString('utf8'),
      ),
      // A conflict status with no path to show for it is not a clean merge.
      needsHandResolution:
        hasUnmarkableConflict || !allMarked || (conflicted && conflicts.size === 0),
    };
  },
});
