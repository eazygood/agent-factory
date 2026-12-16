import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  BASE_BRANCH,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const MISSING_COMMIT = '0'.repeat(40);
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

const baseClonePath = () => join(sandbox.root(), 'base');
const checkoutPath = () => join(sandbox.root(), 'session');

const cloneBase = async () => {
  await adapter.cloneBranch({
    url: sandbox.remote(),
    branch: BASE_BRANCH,
    dir: baseClonePath(),
    token: TOKEN,
  });

  return adapter.headCommit({ dir: baseClonePath() });
};

const commitInBaseClone = ({ content }: { content: string }) => {
  git({ cwd: baseClonePath(), args: ['commit', '--quiet', '--allow-empty', '-m', content] });

  return git({ cwd: baseClonePath(), args: ['rev-parse', 'HEAD'] }).trim();
};

const objectFileInodes = async ({ repository }: { repository: string }) => {
  const objectsDir = join(repository, '.git', 'objects');
  const inodes = new Set<bigint>();

  for (const relativePath of await readdir(objectsDir, { recursive: true })) {
    const info = await stat(join(objectsDir, relativePath), { bigint: true });

    if (info.isFile()) {
      inodes.add(info.ino);
    }
  }

  return inodes;
};

const inodesSharedWith = async ({ repository, other }: { repository: string; other: string }) => {
  const otherInodes = await objectFileInodes({ repository: other });

  return [...(await objectFileInodes({ repository }))].filter((inode) => otherInodes.has(inode));
};

describe('createGitAdapter.cloneLocal', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('shares no object file with the source, which a plain local clone does', async () => {
    const commit = await cloneBase();
    const plainClonePath = join(sandbox.root(), 'plain');

    git({ cwd: sandbox.root(), args: ['clone', '--quiet', baseClonePath(), plainClonePath] });
    await adapter.cloneLocal({ sourceDir: baseClonePath(), dir: checkoutPath(), commit });

    expect(
      await inodesSharedWith({ repository: plainClonePath, other: baseClonePath() }),
    ).not.toEqual([]);
    expect(await inodesSharedWith({ repository: checkoutPath(), other: baseClonePath() })).toEqual(
      [],
    );
  });

  it('asks git for --no-hardlinks and puts the directories after "--"', async () => {
    const commit = await cloneBase();
    const logging = await sandbox.loggingGit();
    const logged = createGitAdapter({ gitBinary: logging.binary });

    await logged.cloneLocal({ sourceDir: baseClonePath(), dir: checkoutPath(), commit });

    const [cloneCall] = (await logging.calls()).filter((call) => / clone /.test(call));

    expect(cloneCall).toContain(' --no-hardlinks ');
    expect(cloneCall).toMatch(new RegExp(` -- ${baseClonePath()} ${checkoutPath()}$`));
  });

  it('leaves a clean detached HEAD at the commit, not at the tip of the source', async () => {
    const olderCommit = await cloneBase();

    await writeFile(join(baseClonePath(), 'README.md'), 'newer\n');
    git({ cwd: baseClonePath(), args: ['commit', '--quiet', '-am', 'newer'] });
    await adapter.cloneLocal({
      sourceDir: baseClonePath(),
      dir: checkoutPath(),
      commit: olderCommit,
    });

    expect(git({ cwd: checkoutPath(), args: ['rev-parse', 'HEAD'] }).trim()).toBe(olderCommit);
    expect(git({ cwd: checkoutPath(), args: ['rev-parse', '--abbrev-ref', 'HEAD'] }).trim()).toBe(
      'HEAD',
    );
    expect(git({ cwd: checkoutPath(), args: ['status', '--porcelain'] })).toBe('');
    expect(await readFile(join(checkoutPath(), 'README.md'), 'utf8')).toBe('hello\nworld\n');
  });

  it('leaves the source clone where it was', async () => {
    await cloneBase();
    const tip = commitInBaseClone({ content: 'tip' });

    await adapter.cloneLocal({ sourceDir: baseClonePath(), dir: checkoutPath(), commit: tip });

    expect(await adapter.headCommit({ dir: baseClonePath() })).toBe(tip);
    expect(git({ cwd: baseClonePath(), args: ['status', '--porcelain'] })).toBe('');
  });

  it.each([['--upload-pack=x'], [''], ['main'], ['HEAD'], ['abc123']])(
    'refuses the commit %j before running git',
    async (commit) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });

      await expect(
        logged.cloneLocal({ sourceDir: baseClonePath(), dir: checkoutPath(), commit }),
      ).rejects.toThrow('The object id is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );

  it('rejects a commit the source does not have', async () => {
    await cloneBase();

    await expect(
      adapter.cloneLocal({
        sourceDir: baseClonePath(),
        dir: checkoutPath(),
        commit: MISSING_COMMIT,
      }),
    ).rejects.toThrow(/^git checkout failed: exit status \d+$/);
  });
});
