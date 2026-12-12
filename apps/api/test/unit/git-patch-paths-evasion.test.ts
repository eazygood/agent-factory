import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';

const patchOf = (...lines: string[]) => `${lines.join('\n')}\n`;
const paths = (...lines: string[]) => exportPatchPaths({ patch: patchOf(...lines) });

// `git apply` removes one leading directory from every name, whatever it is called, so the
// guard sees the path the patch will land on only if this function drops exactly one too.
describe('exportPatchPaths against a patch built to hide a path', () => {
  it('drops one leading component whatever it is, as git apply -p1 does', () => {
    expect(
      paths(
        'diff --git x/.github/ci.yml x/.github/ci.yml',
        '--- q/.github/ci.yml',
        '+++ w/.github/ci.yml',
      ),
    ).toEqual(['.github/ci.yml']);
  });

  it('reads a plain unified diff that has no diff --git line', () => {
    expect(paths('--- a/.github/x.yml', '+++ b/.github/x.yml', '@@ -1 +1 @@', '-a', '+b')).toEqual([
      '.github/x.yml',
    ]);
  });

  it('reports a ---/+++ look-alike inside a hunk rather than risk missing a header', () => {
    expect(
      paths(
        'diff --git a/notes.md b/notes.md',
        '--- a/notes.md',
        '+++ b/notes.md',
        '@@ -1 +1,2 @@',
        ' keep',
        '+++ b/.github/workflows/x.yml',
      ),
    ).toEqual(['notes.md', '.github/workflows/x.yml']);
  });

  it('finds a path whose directory name contains " b/" using the matching halves', () => {
    expect(
      paths(
        'diff --git a/foo b/.github/x b/foo b/.github/x',
        '--- a/foo b/.github/x\t',
        '+++ b/foo b/.github/x\t',
      ),
    ).toEqual(['foo b/.github/x']);
  });

  it('keeps reading ---/+++ and rename lines when a header is too ambiguous to split', () => {
    const spaces = ' '.repeat(5_000);

    expect(
      paths(
        `diff --git a/p${spaces}q b/r${spaces}s`,
        'rename from .github/old.yml',
        'rename to elsewhere.yml',
      ),
    ).toEqual(['.github/old.yml', 'elsewhere.yml']);
  });

  it('is exposed on the git adapter with the same behaviour', () => {
    const adapter = createGitAdapter();

    expect(adapter.exportPatchPaths({ patch: patchOf('diff --git a/x.txt b/y.txt') })).toEqual([
      'x.txt',
      'y.txt',
    ]);
  });
});
