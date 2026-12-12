import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import { patchOf } from '../support/hostile-patches.ts';

const paths = (...lines: string[]) => exportPatchPaths({ patch: patchOf(...lines) });

// The spellings git accepts for the same thing. Each has a real-git counterpart in
// git-patch-paths-hostile*.test.ts; these pin the exact names the parser returns.
describe('exportPatchPaths on the other spellings git accepts', () => {
  it('reads rename old/new, the legacy spelling of rename from/to', () => {
    expect(
      paths(
        'diff --git a/README.md b/README.md',
        'rename old README.md',
        'rename new .github/x.yml',
      ),
    ).toEqual(['README.md', '.github/x.yml']);
  });

  it('reads a rename that mixes the two spellings', () => {
    expect(
      paths(
        'diff --git a/README.md b/README.md',
        'rename from README.md',
        'rename new .github/x.yml',
      ),
    ).toEqual(['README.md', '.github/x.yml']);
  });

  it('splits a header on a tab as well as on a space', () => {
    expect(
      paths('diff --git a/.github/run.sh\tb/.github/run.sh', 'old mode 100644', 'new mode 100755'),
    ).toEqual(['.github/run.sh']);
  });

  it('keeps a space inside a name when the halves are tab-separated', () => {
    expect(paths('diff --git a/.github/my file\tb/.github/my file', 'old mode 100644')).toEqual([
      '.github/my file',
    ]);
  });

  it('ends an unquoted name at a carriage return, as git does for a patch gone through CRLF', () => {
    expect(
      paths('diff --git a/a.md b/a.md', 'rename from a.md\r\r', 'rename to .github/crlf.yml\r\r'),
    ).toEqual(['a.md', '.github/crlf.yml']);
  });

  it('does not take /dev/null with a carriage return for a file called dev/null', () => {
    expect(paths('--- a/x.md\r', '+++ /dev/null\r')).toEqual(['x.md']);
  });
});

describe('exportPatchPaths on a plain diff whose name ends at a timestamp', () => {
  const STAMP = '2020-01-01 00:00:00.000000000 +0000';

  it('reads the name both ways, cut at the first tab and cut before the timestamp', () => {
    expect(paths('--- /dev/null', `+++ a\tb/.github/x.yml\t${STAMP}`)).toEqual([
      'a',
      '.github/x.yml',
      'a\tb/.github/x.yml',
    ]);
  });

  it('reads only the first-tab name when there is no timestamp', () => {
    expect(paths('--- /dev/null', '+++ b/dir/x.yml\tnote')).toEqual(['dir/x.yml']);
  });

  it('keeps a carriage return inside the name, where it would end the name without a timestamp', () => {
    expect(paths('--- /dev/null', `+++ a\r/.github/x.yml\t${STAMP}`)).toEqual([
      'a',
      '.github/x.yml',
      'a\r/.github/x.yml',
    ]);
  });

  it('leaves the carriage returns that end the name before the timestamp out of it', () => {
    expect(paths(`--- a/x.md\r\t${STAMP}`, `+++ b/x.md\r\r ${STAMP}`)).toEqual(['x.md']);
  });

  it('reads a plain timestamped name once', () => {
    expect(paths(`--- a/x.md\t${STAMP}`, `+++ b/x.md\t${STAMP}`)).toEqual(['x.md']);
  });
});

describe('exportPatchPaths when git guesses -p0', () => {
  it('also reads the later headers with no component removed', () => {
    const reported = paths(
      '--- foo',
      '+++ foo',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      'diff --git .github/run.sh .github/run.sh',
      'old mode 100644',
    );

    expect(reported).toContain('.github/run.sh');
  });

  it('reads one component off as usual when every name has a directory', () => {
    expect(paths('--- a/x/y.md', '+++ b/x/y.md')).toEqual(['x/y.md']);
  });
});
