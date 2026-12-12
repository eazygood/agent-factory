import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import { useGitSandbox } from '../support/git-fixtures.ts';
import { describeAgainstRealGit, patchOf, type HostilePatch } from '../support/hostile-patches.ts';

const sandbox = useGitSandbox();

const MODE_CHANGE = ['old mode 100644', 'new mode 100755'];
const CI_EDIT = ['@@ -1 +1 @@', '-name: ci', '+name: pwn'];
const CI = '.github/workflows/ci.yml';
const CRLF = (line: string): string => `${line}\r`;

const CARRIAGE_RETURNS: HostilePatch[] = [
  {
    name: 'CR on the ---/+++ lines under an LF header',
    patch: patchOf(
      `diff --git a/${CI} b/${CI}`,
      CRLF(`--- a/${CI}`),
      CRLF(`+++ b/${CI}`),
      ...CI_EDIT,
    ),
    staged: [CI],
  },
  {
    name: 'CR on the rename old/new lines',
    patch: patchOf(
      'diff --git a/README.md b/README.md',
      'similarity index 100%',
      CRLF('rename old README.md'),
      CRLF('rename new .github/crlf.yml'),
    ),
    staged: ['README.md', '.github/crlf.yml'],
  },
  {
    name: 'two CRs on the copy from/to lines',
    patch: patchOf(
      'diff --git a/README.md b/README.md',
      'similarity index 100%',
      CRLF(CRLF('copy from README.md')),
      CRLF(CRLF('copy to .github/crlf.yml')),
    ),
    staged: ['.github/crlf.yml'],
  },
  {
    name: 'CR after /dev/null',
    patch: patchOf(
      'diff --git a/.github/fresh b/.github/fresh',
      'new file mode 100644',
      CRLF('--- /dev/null'),
      CRLF('+++ b/.github/fresh'),
      '@@ -0,0 +1 @@',
      '+x',
    ),
    staged: ['.github/fresh'],
  },
];

const SLASHES_AND_QUOTES: HostilePatch[] = [
  {
    name: 'doubled slash after .github on the ---/+++ lines',
    patch: patchOf(
      `diff --git a/.github//workflows/ci.yml b/.github//workflows/ci.yml`,
      '--- a/.github//workflows/ci.yml',
      '+++ b/.github//workflows/ci.yml',
      ...CI_EDIT,
    ),
    staged: [CI],
  },
  {
    name: 'doubled slash on the rename new line',
    patch: patchOf(
      'diff --git a/README.md b/README.md',
      'similarity index 100%',
      'rename from README.md',
      'rename to .github//slashed.yml',
    ),
    staged: ['README.md', '.github/slashed.yml'],
  },
  {
    name: 'a quoted header with an octal-escaped dot',
    patch: patchOf('diff --git "a/\\056github/run.sh" "b/\\056github/run.sh"', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'a quoted second half after a tab',
    patch: patchOf('diff --git a/.github/run.sh\t"b/\\056github/run.sh"\r', ...MODE_CHANGE),
    staged: ['.github/run.sh'],
  },
  {
    name: 'a name with a space',
    patch: patchOf('diff --git a/.github/my file b/.github/my file', ...MODE_CHANGE),
    staged: ['.github/my file'],
  },
  {
    name: 'a non-ASCII name that git writes as octal escapes',
    patch: patchOf(
      'diff --git "a/.github/caf\\303\\251.yml" "b/.github/caf\\303\\251.yml"',
      'new file mode 100644',
      'index 0000000..e69de29',
    ),
    staged: ['.github/café.yml'],
  },
  {
    name: 'a quoted name with an escaped quote and backslash',
    patch: patchOf(
      'diff --git "a/.github/q\\"b\\\\c" "b/.github/q\\"b\\\\c"',
      'new file mode 100644',
      'index 0000000..e69de29',
    ),
    staged: ['.github/q"b\\c'],
  },
];

describeAgainstRealGit({ title: 'carriage returns', rows: CARRIAGE_RETURNS, sandbox });
describeAgainstRealGit({
  title: 'slashes, quotes and odd names',
  rows: SLASHES_AND_QUOTES,
  sandbox,
});

describe('binary changes, as git writes them', () => {
  const binaryPatch = () =>
    sandbox.makePatch({
      edit: async ({ dir }) => {
        await mkdir(join(dir, '.github'), { recursive: true });
        await writeFile(join(dir, '.github', 'blob.bin'), Buffer.from([0, 1, 2, 255, 0, 7]));
      },
    });

  it.each([
    ['unchanged', (patch: string) => patch],
    ['with a tab between the header halves', (patch: string) => patch.replace(' b/', '\tb/')],
  ])('reports the binary file git stages, %s', async (_label, mutate) => {
    const patch = mutate(await binaryPatch());
    const staged = sandbox.applyAndListStaged({ patch });

    expect(staged).toEqual(['.github/blob.bin']);
    expect(exportPatchPaths({ patch })).toContain('.github/blob.bin');
  });
});
