import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';

const patchOf = (...lines: string[]) => `${lines.join('\n')}\n`;
const paths = (...lines: string[]) => exportPatchPaths({ patch: patchOf(...lines) });

describe('exportPatchPaths sides of a change', () => {
  it('returns both sides of a rename out of .github, from the header and the rename lines', () => {
    expect(
      paths(
        'diff --git a/.github/workflows/ci.yml b/src/ci.yml',
        'similarity index 100%',
        'rename from .github/workflows/ci.yml',
        'rename to src/ci.yml',
      ),
    ).toEqual(['.github/workflows/ci.yml', 'src/ci.yml']);
  });

  it('returns both sides of a rename into .github, edited on the way, each path once', () => {
    expect(
      paths(
        'diff --git a/src/deploy.yml b/.github/workflows/deploy.yml',
        'similarity index 80%',
        'rename from src/deploy.yml',
        'rename to .github/workflows/deploy.yml',
        'index 1111111..2222222 100644',
        '--- a/src/deploy.yml',
        '+++ b/.github/workflows/deploy.yml',
        '@@ -1 +1 @@',
        '-on: push',
        '+on: pull_request',
      ),
    ).toEqual(['src/deploy.yml', '.github/workflows/deploy.yml']);
  });

  it('returns both sides of a copy', () => {
    expect(
      paths(
        'diff --git a/src/a.yml b/.github/b.yml',
        'similarity index 100%',
        'copy from src/a.yml',
        'copy to .github/b.yml',
      ),
    ).toEqual(['src/a.yml', '.github/b.yml']);
  });

  it("returns a deletion's old path and ignores /dev/null", () => {
    expect(
      paths(
        'diff --git a/.github/CODEOWNERS b/.github/CODEOWNERS',
        'deleted file mode 100644',
        'index 1234567..0000000',
        '--- a/.github/CODEOWNERS',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-* @owner',
      ),
    ).toEqual(['.github/CODEOWNERS']);
  });

  it("returns a creation's new path and ignores /dev/null", () => {
    expect(
      paths(
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        'index 0000000..1234567',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '@@ -0,0 +1 @@',
        '+export {};',
      ),
    ).toEqual(['src/new.ts']);
  });

  it('returns a mode-only change from the header alone', () => {
    expect(paths('diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755')).toEqual([
      'run.sh',
    ]);
  });

  it('returns a binary patch from the header alone', () => {
    expect(
      paths(
        'diff --git a/assets/logo.png b/assets/logo.png',
        'index 8352675..eaf36c1 100644',
        'GIT binary patch',
        'literal 4',
        'LcmZQzWMT#Y01f~L',
        '',
        'literal 3',
        'KcmZQzWC8#H2LJ>B',
        '',
      ),
    ).toEqual(['assets/logo.png']);
  });

  it('lists every file of a multi-file patch once, in order of appearance', () => {
    expect(
      paths(
        'diff --git a/b.txt b/b.txt',
        '--- a/b.txt',
        '+++ b/b.txt',
        'diff --git a/a.txt b/a.txt',
        '--- a/a.txt',
        '+++ b/a.txt',
        'diff --git a/b.txt b/b.txt',
        'old mode 100644',
        'new mode 100755',
      ),
    ).toEqual(['b.txt', 'a.txt']);
  });

  it('returns nothing for an empty patch', () => {
    expect(exportPatchPaths({ patch: '' })).toEqual([]);
    expect(exportPatchPaths({ patch: '  \n\n' })).toEqual([]);
  });
});

describe('exportPatchPaths spellings of a path', () => {
  it('returns a case variant such as .GitHub verbatim, leaving the policy to the caller', () => {
    expect(
      paths(
        'diff --git a/.GitHub/workflows/x.yml b/.GitHub/workflows/x.yml',
        '--- a/.GitHub/workflows/x.yml',
        '+++ b/.GitHub/workflows/x.yml',
      ),
    ).toEqual(['.GitHub/workflows/x.yml']);
  });

  it('reads a path with a space, whose ---/+++ lines end in a tab', () => {
    expect(
      paths(
        'diff --git a/my dir/my file.md b/my dir/my file.md',
        'index 7898192..422c2b7 100644',
        '--- a/my dir/my file.md\t',
        '+++ b/my dir/my file.md\t',
        '@@ -1 +1,2 @@',
      ),
    ).toEqual(['my dir/my file.md']);
  });

  it('reads a header-only path with a space by splitting at the halves that match', () => {
    expect(
      paths(
        'diff --git a/my dir/run it.sh b/my dir/run it.sh',
        'old mode 100644',
        'new mode 100755',
      ),
    ).toEqual(['my dir/run it.sh']);
  });

  it('takes a rename between paths with spaces from the rename lines, not the ambiguous header', () => {
    expect(
      paths(
        'diff --git a/old name.txt b/.github/new name.txt',
        'similarity index 100%',
        'rename from old name.txt',
        'rename to .github/new name.txt',
      ),
    ).toEqual(['old name.txt', '.github/new name.txt']);
  });

  it('decodes a quoted non-ASCII path, in the header and in the --- and +++ lines', () => {
    expect(
      paths(
        'diff --git "a/docs/caf\\303\\251.md" "b/docs/caf\\303\\251.md"',
        'index 587be6b..b77b4eb 100644',
        '--- "a/docs/caf\\303\\251.md"',
        '+++ "b/docs/caf\\303\\251.md"',
      ),
    ).toEqual(['docs/café.md']);
  });

  it('decodes quoted escapes for a quote, a backslash, a tab and a newline', () => {
    expect(
      paths(
        'diff --git "a/q\\"uote.txt" "b/q\\"uote.txt"',
        'diff --git "a/tab\\tname.txt" "b/tab\\tname.txt"',
        'diff --git "a/back\\\\slash.txt" "b/back\\\\slash.txt"',
        'diff --git "a/line\\nbreak.txt" "b/line\\nbreak.txt"',
      ),
    ).toEqual(['q"uote.txt', 'tab\tname.txt', 'back\\slash.txt', 'line\nbreak.txt']);
  });

  it('reads quoted rename lines and a quoted second name next to an unquoted first one', () => {
    expect(
      paths(
        'diff --git a/plain.txt "b/caf\\303\\251 \\"x\\".txt"',
        'rename from plain.txt',
        'rename to "caf\\303\\251 \\"x\\".txt"',
      ),
    ).toEqual(['plain.txt', 'café "x".txt']);
  });
});
