import { describe, expect, it } from 'vitest';

import { exportPatchPaths } from '../../src/adapters/git/git-patch-paths.ts';
import { patchOf } from '../support/hostile-patches.ts';

const MODE_CHANGE = ['old mode 100644', 'new mode 100755'];
const HEADER = 'diff --git ';
const HOSTILE_WORDS = 20_000;
const HOSTILE_MEGABYTES = 4;
const BYTES_PER_MEGABYTE = 1_000_000;
const TIME_LIMIT_MS = 3_000;

const headerPaths = (header: string) =>
  exportPatchPaths({ patch: patchOf(`${HEADER}${header}`, ...MODE_CHANGE) });

// Real-git rows for the same shapes are in git-patch-paths-hostile-quoted.test.ts; these pin
// the exact answer and the bounds of the part that is a guess.
describe('exportPatchPaths on a "diff --git" line that holds a quoted name', () => {
  it('reads the quoted second name whatever sits in front of its quote', () => {
    expect(headerPaths('a/.github/run.sh\r"b/.github/run.sh"')).toContain('.github/run.sh');
    expect(headerPaths('a/.github/run.sh junk junk2"b/.github/run.sh"')).toContain(
      '.github/run.sh',
    );
    expect(headerPaths('a/.github/my file junk"b/.github/my file"')).toContain('.github/my file');
  });

  it('decodes the escapes of the quoted name', () => {
    expect(headerPaths('x/.github/my file\r\r"y/\\056github/my\\040file"\r')).toContain(
      '.github/my file',
    );
  });

  it('reads a quoted first name that is followed by a carriage return', () => {
    expect(headerPaths('"a/.github/run.sh"\r"b/.github/run.sh"')).toEqual(['.github/run.sh']);
  });

  it('does not take a quote inside the first path component for the second name', () => {
    expect(headerPaths('x"y/.github/run.sh "z/.github/run.sh"')).toContain('.github/run.sh');
  });

  it('keeps the words of the line as candidates next to the decoded name', () => {
    expect(headerPaths('a/.github/my file junk"b/.github/my file"')).toEqual([
      '.github/my',
      'file',
      'junk',
      '.github/my file',
    ]);
  });

  it('does not throw on a quote that never closes, and still names what opens the line', () => {
    expect(headerPaths('a/.github/run.sh "b/.github/run.sh')).toEqual(['.github/run.sh']);
  });

  it('leaves a line without a quote to the exact halves', () => {
    expect(headerPaths('a/.github/run.sh\tb/.github/run.sh')).toEqual(['.github/run.sh']);
  });
});

describe('exportPatchPaths on a hostile "diff --git" line with quotes', () => {
  it('hands back the line itself once it has more words than it will list', () => {
    const words = Array.from({ length: HOSTILE_WORDS }, (_, index) => `w${index}`).join(' ');
    const reported = headerPaths(`a/.github/${words}"b/.github/${words}"`);

    expect(reported).toContain(`.github/${words}"b/.github/${words}"`);
    expect(reported).toContain('.github/w0');
    expect(reported.length).toBeLessThan(HOSTILE_WORDS);
  });

  it('finishes a megabytes-long mix of spaces, tabs and quotes in a few seconds', () => {
    const unit = ' \t"x y\\"\t ';
    const header = `a/${unit.repeat((HOSTILE_MEGABYTES * BYTES_PER_MEGABYTE) / unit.length)}`;
    const started = Date.now();

    expect(exportPatchPaths({ patch: `${HEADER}${header}\n` }).length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(TIME_LIMIT_MS);
  });

  it('finishes a megabytes-long run of quotes that all close', () => {
    const header = `a/${'"" '.repeat((HOSTILE_MEGABYTES * BYTES_PER_MEGABYTE) / 3)}`;
    const started = Date.now();

    expect(exportPatchPaths({ patch: `${HEADER}${header}\n` }).length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(TIME_LIMIT_MS);
  });

  it('finishes a megabytes-long run of escaped quotes that never close', () => {
    const header = `a/x "${'\\"'.repeat((HOSTILE_MEGABYTES * BYTES_PER_MEGABYTE) / 2)}`;
    const started = Date.now();

    expect(exportPatchPaths({ patch: `${HEADER}${header}\n` }).length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(TIME_LIMIT_MS);
  });
});
