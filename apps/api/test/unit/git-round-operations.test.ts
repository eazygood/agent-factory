import { chmod, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { EXPORT_PATCH_MAX_BYTES } from '../../src/entities/run-constants.ts';
import {
  BASE_BRANCH,
  BINARY_BYTES,
  OTHER_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  cloneMain,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const sandbox = useGitSandbox();
const adapter = createGitAdapter();

// Commits whatever `edit` does to the clone and returns the commit.
const commitIn = async ({ dir, edit }: { dir: string; edit: () => Promise<unknown> }) => {
  await edit();
  git({ cwd: dir, args: ['add', '-A'] });
  git({ cwd: dir, args: ['commit', '--quiet', '-m', 'edit'] });

  return git({ cwd: dir, args: ['rev-parse', 'HEAD'] }).trim();
};

describe('createGitAdapter.mergeBase', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('finds where a branch left main after main moved on', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const forkedAt = await adapter.headCommit({ dir });
    const main = await commitIn({ dir, edit: () => writeFile(join(dir, 'foo'), 'main\n') });

    git({ cwd: dir, args: ['checkout', '--quiet', '-b', OTHER_BRANCH, forkedAt] });
    const branch = await commitIn({ dir, edit: () => writeFile(join(dir, 'foo'), 'branch\n') });

    expect(await adapter.mergeBase({ dir, first: main, second: branch })).toBe(forkedAt);
  });

  it('refuses a revision that is not a full object id', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const head = await adapter.headCommit({ dir });

    await expect(adapter.mergeBase({ dir, first: BASE_BRANCH, second: head })).rejects.toThrow(
      'The object id is not valid',
    );
    await expect(adapter.mergeBase({ dir, first: head, second: '--all' })).rejects.toThrow(
      'The object id is not valid',
    );
  });
});

describe('createGitAdapter.diffPatch', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it("applied to the base gives the head's tree", async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = await adapter.headCommit({ dir });
    const head = await commitIn({
      dir,
      edit: async () => {
        await writeFile(join(dir, 'README.md'), 'HELLO\r\nworld\n\n');
        await writeFile(join(dir, 'logo.bin'), Buffer.concat([BINARY_BYTES, BINARY_BYTES]));
        await rm(join(dir, 'docs/guide.md'));
        await chmod(join(dir, 'run.sh'), 0o755);
      },
    });
    const patch = await adapter.diffPatch({ dir, base, head });
    const tree = await adapter.treeOfCommit({ dir, commit: head });

    git({ cwd: dir, args: ['reset', '--quiet', '--hard', base] });

    expect(await adapter.applyPatch({ dir, patch })).toBe(tree);
  });

  it('runs no external diff or textconv driver', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = await adapter.headCommit({ dir });
    const head = await commitIn({
      dir,
      edit: async () => {
        await writeFile(join(dir, '.gitattributes'), '* diff=evil\n');
        await writeFile(join(dir, 'foo'), 'changed\n');
      },
    });

    git({ cwd: dir, args: ['config', 'diff.external', 'echo EVIL'] });
    git({ cwd: dir, args: ['config', 'diff.evil.textconv', 'echo EVIL'] });

    const patch = await adapter.diffPatch({ dir, base, head });

    expect(patch).toContain('+changed');
    expect(patch).not.toContain('EVIL\n');
  });

  it('refuses a patch that is not valid UTF-8 rather than altering it', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = await adapter.headCommit({ dir });
    const latin1 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    const head = await commitIn({ dir, edit: () => writeFile(join(dir, 'foo'), latin1) });

    await expect(adapter.diffPatch({ dir, base, head })).rejects.toThrow(
      'The patch is not valid UTF-8',
    );
  });

  it('allows as large a patch as the export does, and no larger', async () => {
    const dir = await cloneMain({ adapter, sandbox });
    const base = await adapter.headCommit({ dir });
    const line = `${'x'.repeat(1023)}\n`;
    const writeLines = (bytes: number) => () =>
      writeFile(join(dir, 'foo'), line.repeat(bytes / line.length));
    const large = await commitIn({ dir, edit: writeLines(EXPORT_PATCH_MAX_BYTES * 0.75) });
    const tooLarge = await commitIn({ dir, edit: writeLines(EXPORT_PATCH_MAX_BYTES) });

    await expect(adapter.diffPatch({ dir, base, head: large })).resolves.toContain('+xxx');
    await expect(adapter.diffPatch({ dir, base, head: tooLarge })).rejects.toThrow(
      'git diff failed',
    );
  });
});
