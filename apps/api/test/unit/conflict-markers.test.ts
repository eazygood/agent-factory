import { describe, expect, it } from 'vitest';

import { hasLeftoverMarkers } from '../../src/managers/github/run-pipeline/conflict-markers.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, git } from '../support/git-fixtures.ts';
import { adapter, chain, commitAll, remove, useMerges, write } from '../support/merge-fixtures.ts';

const { diverge } = useMerges();
// Spaces, a leading dash and pathspec magic: the path is only ever compared, never given to git.
const PATH = '-a [b] :(glob)*.md';
const SEPARATOR = '=======';

type Ids = { ours: string; theirs: string };

// Merges two versions of PATH, then judges the tree a resolution writing `content` there makes.
const judge = async ({
  content,
  seed = 'seed\n',
  conflictPaths = [PATH],
}: {
  content: ((ids: Ids) => string) | null;
  seed?: string;
  conflictPaths?: string[];
}) => {
  const sides = await diverge({
    seed: write(PATH, seed),
    ours: write(PATH, `${seed}ours\n`),
    theirs: write(PATH, `${seed}theirs\n`),
  });
  const { dir, ours, theirs } = sides;
  const resolved = await commitAll({
    dir,
    edit: chain(
      content === null ? remove(PATH) : write(PATH, content(sides)),
      write('.gitattributes', '*.md -diff\n'),
    ),
  });
  const tree = git({ cwd: dir, args: ['rev-parse', `${resolved}^{tree}`] }).trim();

  return hasLeftoverMarkers({ git: adapter, dir, tree, ours, theirs, conflictPaths });
};

describe('hasLeftoverMarkers', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each<[string, (ids: Ids) => string]>([
    ['an opening marker', ({ ours }) => `<<<<<<< ${ours}\n`],
    ['a closing marker', ({ theirs }) => `>>>>>>> ${theirs}\n`],
    ['a marker with a path', ({ ours }) => `<<<<<<< ${ours}:src/a.ts\n`],
    ['a longer marker', ({ theirs }) => `${'>'.repeat(12)} ${theirs}\n`],
    ['a separator', () => `ours\n${SEPARATOR}\ntheirs\n`],
    ['a longer separator', () => `${'='.repeat(12)}\n`],
    ['a CRLF separator', () => `ours\r\n${SEPARATOR}\r\ntheirs\r\n`],
    ['a marker after a NUL byte', ({ ours }) => `\0\n<<<<<<< ${ours}\n`],
  ])('finds %s', async (_name, content) => {
    expect(await judge({ content })).toBe(true);
  });

  it.each<[string, (ids: Ids) => string]>([
    ['the other label', ({ theirs }) => `<<<<<<< ${theirs}\n`],
    ['a short marker', ({ ours }) => `<<<<<< ${ours}\n`],
    ['a marker inside a line', ({ ours }) => `see <<<<<<< ${ours}\n`],
    ['a short separator', () => '======\n'],
    ['a separator with text', () => `${SEPARATOR} x\n`],
  ])('ignores %s', async (_name, content) => {
    expect(await judge({ content })).toBe(false);
  });

  it('ignores a separator that a parent already has in the file', async () => {
    const seed = `Title\n${SEPARATOR}\n`;

    expect(await judge({ seed, content: () => seed })).toBe(false);
  });

  it('ignores a separator in a file that did not conflict', async () => {
    expect(await judge({ content: () => `${SEPARATOR}\n`, conflictPaths: [] })).toBe(false);
  });

  it('accepts a resolution that deleted the file', async () => {
    expect(await judge({ content: null })).toBe(false);
  });
});
