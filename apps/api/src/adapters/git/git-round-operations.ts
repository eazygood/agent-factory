import { isUtf8 } from 'node:buffer';

import type { GitRoundPort } from '../../entities/git-round-port.ts';
import { EXPORT_PATCH_MAX_BYTES } from '../../entities/run-constants.ts';
import { assertObjectId, localLimits } from './git-call-inputs.ts';
import type { GitRunner } from './git-runner.ts';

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
});
