import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import {
  BASE_BRANCH,
  BINARY_BYTES,
  REAL_GIT_TEST_TIMEOUT_MS,
  git,
  useGitSandbox,
} from '../support/git-fixtures.ts';

const TOKEN = 'ghs_gitTokenValue123';
const CHECKED_OUT = 'HEAD';
const EXECUTABLE_MODE = 0o755;
const sandbox = useGitSandbox();
const adapter = createGitAdapter();

type Edit = (input: { dir: string }) => Promise<void>;

const put = async ({
  dir,
  path,
  content,
}: {
  dir: string;
  path: string;
  content: string | Buffer;
}) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), content);
};

// Clones the seed, commits one change on top of it and returns what the adapter reports for it.
const changedBy = async ({ edit }: { edit: Edit }) => {
  const dir = sandbox.workDir();

  await adapter.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });

  const base = await adapter.headCommit({ dir });

  await edit({ dir });
  git({ cwd: dir, args: ['add', '-A'] });
  git({ cwd: dir, args: ['commit', '--quiet', '--allow-empty', '-m', 'change'] });

  return { dir, base, paths: await adapter.changedPaths({ dir, base, head: CHECKED_OUT }) };
};

const sorted = (paths: string[]) => [...paths].sort();

describe('createGitAdapter changedPaths', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('reports a rename into .github as the old path and the new one', async () => {
    const { paths } = await changedBy({
      edit: ({ dir }) => rename(join(dir, 'old', 'name.txt'), join(dir, '.github', 'moved.txt')),
    });

    expect(sorted(paths)).toEqual(['.github/moved.txt', 'old/name.txt']);
  });

  it('reports a rename out of .github as the old path and the new one', async () => {
    const { paths } = await changedBy({
      edit: ({ dir }) =>
        rename(join(dir, '.github', 'workflows', 'ci.yml'), join(dir, 'docs', 'ci.yml')),
    });

    expect(sorted(paths)).toEqual(['.github/workflows/ci.yml', 'docs/ci.yml']);
  });

  it('reports a deletion', async () => {
    const { paths } = await changedBy({ edit: ({ dir }) => rm(join(dir, 'docs', 'guide.md')) });

    expect(paths).toEqual(['docs/guide.md']);
  });

  it('reports a binary change', async () => {
    const { paths } = await changedBy({
      edit: ({ dir }) =>
        put({ dir, path: 'logo.bin', content: Buffer.concat([BINARY_BYTES, BINARY_BYTES]) }),
    });

    expect(paths).toEqual(['logo.bin']);
  });

  it('reports a change of mode and nothing else', async () => {
    const { paths } = await changedBy({
      edit: ({ dir }) => chmod(join(dir, '.github', 'run.sh'), EXECUTABLE_MODE),
    });

    expect(paths).toEqual(['.github/run.sh']);
  });

  it('reports no path when nothing changed', async () => {
    const { paths } = await changedBy({ edit: () => Promise.resolve() });

    expect(paths).toEqual([]);
  });

  it('reports a change spread over several commits as one list', async () => {
    const { dir, base } = await changedBy({
      edit: ({ dir }) => put({ dir, path: 'a.txt', content: 'a\n' }),
    });

    await put({ dir, path: '.github/b.txt', content: 'b\n' });
    git({ cwd: dir, args: ['add', '-A'] });
    git({ cwd: dir, args: ['commit', '--quiet', '-m', 'second'] });

    expect(sorted(await adapter.changedPaths({ dir, base, head: CHECKED_OUT }))).toEqual([
      '.github/b.txt',
      'a.txt',
    ]);
  });

  // With -z git quotes nothing, so each name is exactly the bytes on disk.
  it.each([
    ['a space', 'my dir/my file.md'],
    ['non-ASCII letters', 'docs/café.md'],
    ['an embedded newline', '.github/two\nlines.yml'],
    ['a double quote and a backslash', '.github/q"uo\\te.yml'],
    ['a leading dash', '-dash.txt'],
  ])('returns a name with %s as it is on disk', async (_label, name) => {
    const { paths } = await changedBy({
      edit: ({ dir }) => put({ dir, path: name, content: 'x\n' }),
    });

    expect(paths).toEqual([name]);
  });
});

describe('createGitAdapter changedPaths arguments', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each([['-x'], ['--output=/tmp/x'], [''], ['a b'], ['HEAD;ls'], ['\nHEAD']])(
    'refuses the base %j before running git',
    async (base) => {
      const logging = await sandbox.loggingGit();
      const logged = createGitAdapter({ gitBinary: logging.binary });

      await expect(
        logged.changedPaths({ dir: sandbox.workDir(), base, head: CHECKED_OUT }),
      ).rejects.toThrow('The base revision is not valid');

      expect(await logging.calls()).toEqual([]);
    },
  );

  it('accepts a relative revision as the base', async () => {
    const { dir } = await changedBy({
      edit: ({ dir }) => put({ dir, path: 'n.txt', content: 'n\n' }),
    });

    expect(await adapter.changedPaths({ dir, base: 'HEAD~1', head: CHECKED_OUT })).toEqual([
      'n.txt',
    ]);
  });

  it('runs git with the same hardening as every other command, and asks for no rename detection', async () => {
    const logging = await sandbox.loggingGit();
    const logged = createGitAdapter({ gitBinary: logging.binary });
    const { dir, base } = await changedBy({
      edit: ({ dir }) => put({ dir, path: 'n.txt', content: 'n\n' }),
    });

    await logged.changedPaths({ dir, base, head: CHECKED_OUT });

    const [call] = await logging.calls();

    expect(call).toBe(
      `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c credential.helper= diff --name-only --no-renames --ignore-submodules=none -z ${base} HEAD --`,
    );
  });

  it('fails with the subcommand and exit status when the revision does not exist', async () => {
    const { dir } = await changedBy({
      edit: ({ dir }) => put({ dir, path: 'n.txt', content: 'n\n' }),
    });

    await expect(
      adapter.changedPaths({ dir, base: 'no-such-revision', head: CHECKED_OUT }),
    ).rejects.toThrow('git diff failed: exit status 128');
  });
});
