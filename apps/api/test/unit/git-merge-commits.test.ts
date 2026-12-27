import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import {
  AUTHOR,
  BINARY_BYTES,
  REAL_GIT_TEST_TIMEOUT_MS,
  cloneMain,
  git,
} from '../support/git-fixtures.ts';
import { adapter, move, remove, useMerges, write } from '../support/merge-fixtures.ts';

const { sandbox, diverge, mergeOf } = useMerges();

describe('createGitAdapter.mergeCommits', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('a text conflict lists the path and the tree file holds markers labelled with both commit ids', async () => {
    const sides = await diverge({ ours: write('foo', 'ours\n'), theirs: write('foo', 'theirs\n') });

    const merged = await adapter.mergeCommits(sides);

    expect(merged.conflictPaths).toEqual(['foo']);
    expect(merged.needsHandResolution).toBe(false);
    expect(git({ cwd: sides.dir, args: ['cat-file', 'blob', `${merged.tree}:foo`] })).toBe(
      `<<<<<<< ${sides.ours}\nours\n=======\ntheirs\n>>>>>>> ${sides.theirs}\n`,
    );
  });

  it('a clean merge has no conflict paths', async () => {
    const sides = await diverge({ ours: write('foo', 'ours\n'), theirs: write('run.sh', 'x\n') });

    const merged = await adapter.mergeCommits(sides);

    expect(merged).toMatchObject({ conflictPaths: [], needsHandResolution: false });
    expect(git({ cwd: sides.dir, args: ['cat-file', 'blob', `${merged.tree}:run.sh`] })).toBe(
      'x\n',
    );
  });

  it('a binary conflict needs hand resolution', async () => {
    const merged = await mergeOf({
      ours: write('logo.bin', Buffer.concat([BINARY_BYTES, Buffer.from('ours')])),
      theirs: write('logo.bin', Buffer.concat([BINARY_BYTES, Buffer.from('theirs')])),
    });

    expect(merged).toMatchObject({ conflictPaths: ['logo.bin'], needsHandResolution: true });
  });

  it('delete against edit needs hand resolution', async () => {
    const merged = await mergeOf({ ours: write('foo', 'ours\n'), theirs: remove('foo') });

    expect(merged).toMatchObject({ conflictPaths: ['foo'], needsHandResolution: true });
  });

  it('rename against rename needs hand resolution', async () => {
    const merged = await mergeOf({ ours: move('foo', 'mine'), theirs: move('foo', 'yours') });

    expect(merged.conflictPaths).toEqual(['foo', 'mine', 'yours']);
    expect(merged.needsHandResolution).toBe(true);
  });

  it('a path with spaces and non-ASCII characters is marked', async () => {
    const path = ':(glob) café *.txt';
    const merged = await mergeOf({ ours: write(path, 'ours\n'), theirs: write(path, 'theirs\n') });

    expect(merged).toMatchObject({ conflictPaths: [path], needsHandResolution: false });
  });

  // Decoded as UTF-8 both names would read the same, and the marked one would cover the other.
  it('tells apart two names that are not valid UTF-8', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = await adapter.headCommit({ dir });
    const blob = (content: string) =>
      git({
        cwd: dir,
        args: ['hash-object', '-w', '--stdin'],
        input: content,
      }).trim();
    const commitOf = (side: string) => {
      const entries = [
        { byte: 0xfe, mode: side === 'ours' ? '100644' : '100755' },
        { byte: 0xff, mode: '100644' },
      ].map(({ byte, mode }) =>
        Buffer.concat([
          Buffer.from(`${mode} ${blob(`${side}\n`)}\t`),
          Buffer.from([byte]),
          Buffer.from('\0'),
        ]),
      );

      execFileSync('git', ['update-index', '-z', '--index-info'], {
        cwd: dir,
        input: Buffer.concat(entries),
      });

      const tree = git({ cwd: dir, args: ['write-tree'] }).trim();

      return adapter.createCommitFromTree({
        dir,
        tree,
        parents: [base],
        message: side,
        author: AUTHOR,
      });
    };

    const merged = await adapter.mergeCommits({
      dir,
      ours: await commitOf('ours'),
      theirs: await commitOf('theirs'),
    });

    expect(merged.conflictPaths).toHaveLength(2);
    expect(merged.needsHandResolution).toBe(true);
  });

  it('an unknown commit rejects as a failed merge', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const head = await adapter.headCommit({ dir });
    const unknown = '1'.repeat(head.length);

    await expect(adapter.mergeCommits({ dir, ours: head, theirs: unknown })).rejects.toThrow(
      /^git merge-tree failed/u,
    );
    await expect(adapter.mergeCommits({ dir, ours: '--help', theirs: head })).rejects.toThrow(
      'The object id is not valid',
    );
  });
});
