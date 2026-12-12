import { readFile } from 'node:fs/promises';

import { describe, expect, it, vi } from 'vitest';

import { createGitAdapter } from '../../src/adapters/git/git-adapter.ts';
import { useStubGit } from '../support/stub-git.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

const STEERING_VALUE = '/steer/git/elsewhere';
const SCRUBBED = [
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'GIT_EXEC_PATH',
  'GIT_PROXY_COMMAND',
  'GIT_EXTERNAL_DIFF',
];
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
];
const stubs = useStubGit();

// What git itself would see: the stub writes its own environment out and answers like rev-parse.
const environmentSeenByGit = async () => {
  const seen = stubs.path({ name: 'env.txt' });
  const { binary } = await stubs.stub({ body: () => `env > '${seen}'\necho abc` });

  await createGitAdapter({ gitBinary: binary }).headCommit({ dir: stubs.dir() });

  const lines = (await readFile(seen, 'utf8')).split('\n').filter(Boolean);

  return new Map(
    lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
};

describe('createGitAdapter child environment', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each(SCRUBBED)('drops %s, which would let the developer shell steer git', async (name) => {
    vi.stubEnv(name, STEERING_VALUE);

    expect((await environmentSeenByGit()).has(name)).toBe(false);
  });

  it('drops every one of them at once, and the repository variables it dropped before', async () => {
    [...SCRUBBED, ...REPOSITORY_VARIABLES].forEach((name) => vi.stubEnv(name, STEERING_VALUE));

    const seen = await environmentSeenByGit();

    expect([...SCRUBBED, ...REPOSITORY_VARIABLES].filter((name) => seen.has(name))).toEqual([]);
  });

  it('still pins the config variables over whatever the worker was started with', async () => {
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/nonexistent.gitconfig');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '0');
    vi.stubEnv('GIT_TERMINAL_PROMPT', '1');

    const seen = await environmentSeenByGit();

    expect(seen.get('GIT_CONFIG_GLOBAL')).toBe('/dev/null');
    expect(seen.get('GIT_CONFIG_NOSYSTEM')).toBe('1');
    expect(seen.get('GIT_TERMINAL_PROMPT')).toBe('0');
  });

  it('keeps the rest of the environment, so git can still find its own programs', async () => {
    vi.stubEnv('AF9_UNRELATED', 'kept');

    const seen = await environmentSeenByGit();

    expect(seen.get('AF9_UNRELATED')).toBe('kept');
    expect(seen.has('PATH')).toBe(true);
  });
});
