import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRunLogReader } from '../../src/adapters/run-log-reader-adapter.ts';

const WORKING_DIRECTORY = process.cwd();
const FILE_IN_WORKING_DIRECTORY = 'package.json';
const UNREADABLE_MODE = 0o000;
const IS_ROOT = process.getuid?.() === 0;

const drain = async ({ stream }: { stream: Readable }) => {
  const chunks: Buffer[] = [];

  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }

  return Buffer.concat(chunks).toString('utf8');
};

describe('createRunLogReader', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'run-log-reader-'));
  });

  afterAll(() => rm(root, { recursive: true, force: true }));

  it('refuses a relative path even when it would resolve inside the workspaces directory', async () => {
    const reader = createRunLogReader({ workspacesDir: WORKING_DIRECTORY });

    expect(await reader.open({ logPath: FILE_IN_WORKING_DIRECTORY })).toBeNull();
  });

  it('serves that same file when given as an absolute path', async () => {
    const reader = createRunLogReader({ workspacesDir: WORKING_DIRECTORY });

    const stream = await reader.open({
      logPath: join(WORKING_DIRECTORY, FILE_IN_WORKING_DIRECTORY),
    });

    expect(stream).not.toBeNull();
    expect(await drain({ stream: stream as Readable })).toContain('"name"');
  });

  it('serves nothing without a workspaces directory, even for a real absolute path', async () => {
    const reader = createRunLogReader({ workspacesDir: null });

    expect(
      await reader.open({ logPath: join(WORKING_DIRECTORY, FILE_IN_WORKING_DIRECTORY) }),
    ).toBeNull();
  });

  it('serves nothing when the workspaces directory itself does not exist', async () => {
    const reader = createRunLogReader({ workspacesDir: join(root, 'missing') });

    expect(
      await reader.open({ logPath: join(WORKING_DIRECTORY, FILE_IN_WORKING_DIRECTORY) }),
    ).toBeNull();
  });

  it.skipIf(IS_ROOT)('lets a real fault such as a permission error bubble up', async () => {
    const directory = join(root, 'run-1');
    const logPath = join(directory, 'run.log');

    await mkdir(directory);
    await writeFile(logPath, 'unreadable\n');
    await chmod(logPath, UNREADABLE_MODE);
    const reader = createRunLogReader({ workspacesDir: root });

    await expect(reader.open({ logPath })).rejects.toMatchObject({ code: 'EACCES' });
  });
});
