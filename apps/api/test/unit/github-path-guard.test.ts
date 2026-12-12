import { describe, expect, it } from 'vitest';

import { touchesGithubDir } from '../../src/entities/github-path-guard.ts';

describe('touchesGithubDir refuses', () => {
  it.each([
    ['a file in the directory', '.github/workflows/ci.yml'],
    ['the directory itself', '.github'],
    ['a root file named .github', '.github'],
    ['a different case', '.GitHub/workflows/ci.yml'],
    ['an upper case name', '.GITHUB/x'],
    ['a doubled separator', '.github//workflows/ci.yml'],
    ['a leading doubled separator', '//.github/x'],
    ['a trailing carriage return', '.github/x\r'],
    ['a carriage return on the directory', '.github\r'],
    ['a leading dot segment', './.github/x'],
    ['several dot and empty segments', './/./.github//./x'],
    ['a backslash separator', '.github\\workflows\\ci.yml'],
    ['a case change with a doubled separator', '.GitHub//x'],
    ['a parent segment that would climb out of the directory', '.github/../x'],
    ['a parent segment that would climb back into the directory', 'a/../.github/x'],
    ['a parent segment with no .github in the path', 'src/../x'],
    ['a parent segment on its own', '..'],
    ['a parent segment with a carriage return', 'src/..\r/x'],
    ['a parent segment after a backslash', 'src\\..\\x'],
    ['a whole header line that climbs out of the directory', '.github/ci.yml b/../../z'],
  ])('%s', (_name, path) => {
    expect(touchesGithubDir({ paths: [path] })).toBe(true);
  });

  it('the old side of a rename, listed on its own', () => {
    expect(touchesGithubDir({ paths: ['.github/a.yml', 'a.yml'] })).toBe(true);
  });

  it('the new side of a rename, listed on its own', () => {
    expect(touchesGithubDir({ paths: ['a.yml', '.github/a.yml'] })).toBe(true);
  });

  it('one hit among many harmless paths', () => {
    const paths = ['src/a.ts', 'src/b.ts', 'README.md', '.github/CODEOWNERS', 'docs/c.md'];

    expect(touchesGithubDir({ paths })).toBe(true);
  });
});

describe('touchesGithubDir allows', () => {
  it.each([
    ['an empty list', []],
    ['ordinary paths', ['src/a.ts', 'README.md', 'docs/github.md']],
    ['a nested .github directory', ['a/.github/x']],
    ['a nested .github after a dot segment', ['./a/.github/x']],
    ['a name that only starts with .github', ['.githubx/y']],
    ['a name that ends with .github', ['x.github/y']],
    ['a file named like the directory with an extension', ['.github.yml']],
    ['an empty path', ['']],
    ['dot segments only', ['./.', './/']],
  ])('%s', (_name, paths) => {
    expect(touchesGithubDir({ paths })).toBe(false);
  });
});
