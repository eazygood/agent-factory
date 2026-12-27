import { chmod, mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { REAL_GIT_TEST_TIMEOUT_MS, git } from '../support/git-fixtures.ts';
import {
  adapter,
  chain,
  move,
  remove,
  useMerges,
  write,
  type Edit,
} from '../support/merge-fixtures.ts';
import { useStubGit } from '../support/stub-git.ts';

const { diverge, mergeOf } = useMerges();
const stubs = useStubGit();

const makeDir =
  (path: string): Edit =>
  ({ dir }) =>
    mkdir(join(dir, path));
const executable =
  (path: string): Edit =>
  ({ dir }) =>
    chmod(join(dir, path), 0o755);
const link =
  (target: string, path: string): Edit =>
  ({ dir }) =>
    symlink(target, join(dir, path));
// The directory keeps `add -A` from dropping the entry again.
const submodule =
  (digit: string): Edit =>
  async ({ dir }) => {
    await mkdir(join(dir, 's'));
    git({
      cwd: dir,
      args: ['update-index', '--add', '--cacheinfo', `160000,${digit.repeat(40)},s`],
    });
  };

const FILES = ['1', '2', '3', '4'];
// d's files go to two directories evenly, so git cannot say where d/new belongs.
const splitDirectory = {
  seed: chain(makeDir('d'), ...FILES.map((name) => write(`d/${name}`, `content ${name}\n`))),
  ours: chain(
    makeDir('e'),
    makeDir('g'),
    ...FILES.map((name) => move(`d/${name}`, `${name < '3' ? 'e' : 'g'}/${name}`)),
  ),
  theirs: write('d/new', 'new\n'),
};

describe('mergeCommits needsHandResolution', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('is set when git reports a conflict and lists no path', async () => {
    const merged = await mergeOf(splitDirectory);

    expect(merged).toMatchObject({ conflictPaths: [], needsHandResolution: true });
  });

  it('is set when such a conflict sits beside a marked one', async () => {
    const merged = await mergeOf({
      ...splitDirectory,
      ours: chain(splitDirectory.ours, write('foo', 'ours\n')),
      theirs: chain(splitDirectory.theirs, write('foo', 'theirs\n')),
    });

    expect(merged).toMatchObject({ conflictPaths: ['foo'], needsHandResolution: true });
  });

  it('is set by the exit status alone', async () => {
    const { binary } = await stubs.stub({ body: () => "printf '%040d\\000' 0; exit 1" });
    const id = '1'.repeat(40);

    const merged = await createGitAdapter({ gitBinary: binary }).mergeCommits({
      dir: stubs.dir(),
      ours: id,
      theirs: id,
    });

    expect(merged.needsHandResolution).toBe(true);
  });

  it('is set when markers exist but the file modes differ', async () => {
    const merged = await mergeOf({
      ours: write('f', 'ours\n'),
      theirs: chain(write('f', 'theirs\n'), executable('f')),
    });

    expect(merged).toMatchObject({ conflictPaths: ['f'], needsHandResolution: true });
  });

  it('is set when the file that was deleted on one side carries a faked marker', async () => {
    const sides = await diverge({ ours: remove('foo'), theirs: write('foo', 'edited\n') });

    // theirs is rewritten once ours has an id to name.
    git({ cwd: sides.dir, args: ['checkout', '--quiet', sides.theirs] });
    await write('foo', `<<<<<<< ${sides.ours}\n`)(sides);
    git({ cwd: sides.dir, args: ['commit', '--quiet', '-am', 'fake'] });
    const theirs = await adapter.headCommit({ dir: sides.dir });

    const merged = await adapter.mergeCommits({ ...sides, theirs });

    expect(merged).toMatchObject({ conflictPaths: ['foo'], needsHandResolution: true });
  });

  it.each([
    { kind: 'symlink', ours: link('x', 'f'), theirs: link('y', 'f') },
    { kind: 'symlink against file', ours: link('x', 'f'), theirs: write('f', 'text\n') },
    { kind: 'submodule', ours: submodule('1'), theirs: submodule('2') },
    {
      kind: 'directory against file',
      ours: chain(makeDir('f'), write('f/x', 'ours\n')),
      theirs: write('f', 'theirs\n'),
    },
  ])('is set for a $kind conflict', async ({ ours, theirs }) => {
    const merged = await mergeOf({ ours, theirs });

    expect(merged.conflictPaths.length).toBeGreaterThan(0);
    expect(merged.needsHandResolution).toBe(true);
  });
});
