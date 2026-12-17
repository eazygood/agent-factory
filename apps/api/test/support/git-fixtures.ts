import { execFileSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach } from 'vitest';

import type { GitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { TOKEN } from './git-adapter-calls.ts';

export const BASE_BRANCH = 'main';
export const OTHER_BRANCH = 'other';
export const BINARY_BYTES = Buffer.from([0, 1, 2, 3, 255, 254, 253, 0, 10, 13, 128]);
export const AUTHOR = {
  name: 'factory-bot[bot]',
  email: '555+factory-bot[bot]@users.noreply.github.com',
};

// Real git (or a stub shell) per call, and the sandbox's million-line export streams, can outlast
// the 5 s default under a full parallel run.
export const REAL_GIT_TEST_TIMEOUT_MS = 20_000;

const EXECUTABLE_MODE = 0o755;
// Set per call so the developer's own git config (signing, default branch) cannot leak in.
const FIXTURE_CONFIG = [
  '-c',
  'user.name=Seed',
  '-c',
  'user.email=seed@example.test',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.hooksPath=/dev/null',
];

export const git = ({
  cwd,
  args,
  input,
}: {
  cwd: string;
  args: string[];
  input?: string;
}): string =>
  execFileSync('git', [...FIXTURE_CONFIG, ...args], {
    cwd,
    input,
    encoding: 'utf8',
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });

const SEED_FILES: Record<string, string> = {
  'README.md': 'hello\nworld\n',
  'docs/guide.md': 'guide\n',
  'old/name.txt': 'rename me\n',
  '.github/workflows/ci.yml': 'name: ci\n',
  'run.sh': '#!/bin/sh\necho hi\n',
  '.github/run.sh': '#!/bin/sh\necho gh\n',
  '.github/empty': '',
  '.github/my file': 'spaced\n',
  emptyroot: '',
  foo: 'x\n',
};

const seedRemote = async ({ remote, seed }: { remote: string; seed: string }) => {
  git({ cwd: seed, args: ['init', '-b', BASE_BRANCH, '.'] });

  for (const [path, content] of Object.entries(SEED_FILES)) {
    await mkdir(dirname(join(seed, path)), { recursive: true });
    await writeFile(join(seed, path), content);
  }

  await writeFile(join(seed, 'logo.bin'), BINARY_BYTES);
  git({ cwd: seed, args: ['add', '-A'] });
  git({ cwd: seed, args: ['commit', '-m', 'seed'] });
  git({ cwd: seed, args: ['branch', OTHER_BRANCH] });
  git({ cwd: seed, args: ['push', remote, BASE_BRANCH, OTHER_BRANCH] });
};

// A real bare repository plus scratch clones, all under one temporary directory per test.
export const useGitSandbox = () => {
  let root = '';
  let scratch = 0;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'git-adapter-'));
    const seed = join(root, 'seed');

    await mkdir(seed);
    git({ cwd: root, args: ['init', '--bare', '-b', BASE_BRANCH, 'remote.git'] });
    await seedRemote({ remote: join(root, 'remote.git'), seed });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const remote = () => join(root, 'remote.git');

  // Clones the remote, lets the test edit the clone, and returns what `git diff` makes of it.
  const makePatch = async ({ edit }: { edit: (input: { dir: string }) => Promise<void> }) => {
    scratch += 1;
    const dir = join(root, `scratch-${scratch}`);

    git({ cwd: root, args: ['clone', '--quiet', remote(), dir] });
    await edit({ dir });
    git({ cwd: dir, args: ['add', '-A'] });

    return git({ cwd: dir, args: ['diff', '--cached', '-M', '--binary'] });
  };

  // A commit on `branch` of the remote, made from a scratch clone, so a clone taken earlier does
  // not have it.
  const commitOnRemote = async ({ branch, label }: { branch: string; label: string }) => {
    const scratchDir = join(root, `commit-${label}`);

    git({ cwd: root, args: ['clone', '--quiet', '--branch', branch, remote(), scratchDir] });
    await writeFile(join(scratchDir, 'README.md'), `${label}\n`);
    git({ cwd: scratchDir, args: ['commit', '--quiet', '-am', label] });
    git({ cwd: scratchDir, args: ['push', '--quiet', 'origin', branch] });

    return git({ cwd: scratchDir, args: ['rev-parse', 'HEAD'] }).trim();
  };

  // What real `git apply --index` stages for a patch, as NUL-split names with no rename detection.
  // It throws when git refuses the patch, so a test only ever reasons about patches that apply.
  const applyAndListStaged = ({ patch }: { patch: string }): string[] => {
    scratch += 1;
    const dir = join(root, `scratch-${scratch}`);

    git({ cwd: root, args: ['clone', '--quiet', remote(), dir] });
    git({ cwd: dir, args: ['apply', '--index', '--whitespace=nowarn', '-'], input: patch });

    const names = git({
      cwd: dir,
      args: ['diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD'],
    }).split('\0');

    names.pop();

    return names;
  };

  // A git that logs every invocation before running the real one, to show what the adapter asked for.
  const loggingGit = async () => {
    const binary = join(root, 'logging-git.sh');
    const logPath = join(root, 'git-calls.log');

    await writeFile(binary, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${logPath}'\nexec git "$@"\n`);
    await chmod(binary, EXECUTABLE_MODE);

    return {
      binary,
      calls: async () =>
        (await readFile(logPath, 'utf8').catch(() => '')).split('\n').filter(Boolean),
    };
  };

  return {
    root: () => root,
    remote,
    workDir: () => join(root, 'work'),
    makePatch,
    commitOnRemote,
    applyAndListStaged,
    loggingGit,
  };
};

export type GitSandbox = ReturnType<typeof useGitSandbox>;

// Clones the remote's base branch into the sandbox's work directory, which it returns.
export const cloneMain = async ({
  adapter,
  sandbox,
}: {
  adapter: GitAdapter;
  sandbox: GitSandbox;
}): Promise<string> => {
  const dir = sandbox.workDir();

  await adapter.cloneBranch({ url: sandbox.remote(), branch: BASE_BRANCH, dir, token: TOKEN });

  return dir;
};
