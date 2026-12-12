import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import { BINARY_BYTES, REAL_GIT_TEST_TIMEOUT_MS, useGitSandbox } from '../support/git-fixtures.ts';

const EXECUTABLE_MODE = 0o755;
const sandbox = useGitSandbox();

// Real `git diff` output, so the parser is checked against what git writes rather than what
// this file assumes it writes.
describe(
  'exportPatchPaths on a patch written by git',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it('returns every path of a mixed change: spaces, non-ASCII, rename, deletion, binary and mode', async () => {
      const patch = await sandbox.makePatch({
        edit: async ({ dir }) => {
          await mkdir(join(dir, 'my dir'), { recursive: true });
          await writeFile(join(dir, 'my dir', 'my file.md'), 'spaced\n');
          await writeFile(join(dir, 'docs', 'café.md'), 'accent\n');
          await rm(join(dir, 'docs', 'guide.md'));
          await rename(join(dir, 'old', 'name.txt'), join(dir, '.github', 'new name.txt'));
          await writeFile(join(dir, 'logo.bin'), Buffer.concat([BINARY_BYTES, BINARY_BYTES]));
          await chmod(join(dir, 'run.sh'), EXECUTABLE_MODE);
        },
      });

      expect(exportPatchPaths({ patch }).sort()).toEqual(
        [
          '.github/new name.txt',
          'docs/café.md',
          'docs/guide.md',
          'logo.bin',
          'my dir/my file.md',
          'old/name.txt',
          'run.sh',
        ].sort(),
      );
    });
  },
);
