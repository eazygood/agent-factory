import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createRunLog } from '../../src/adapters/run-log-adapter.ts';
import { useRunLogDirectory } from '../support/run-log-directory.ts';

const REDACTED = '[REDACTED]';
const FILE_MODE_MASK = 0o777;
const OWNER_ONLY_MODE = 0o600;
const MANY_LINES = 500;

const { directory, logPath, readLog } = useRunLogDirectory();

describe('createRunLog writes', () => {
  it('appends each write as one line, in call order', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('first');
    log.write('second');
    log.write('third');
    await log.close();

    expect(await readLog()).toBe('first\nsecond\nthird\n');
  });

  it('keeps the order of a long burst of writes', async () => {
    const log = createRunLog({ path: logPath() });

    for (let i = 0; i < MANY_LINES; i += 1) {
      log.write(`line ${i}`);
    }
    await log.close();

    const lines = (await readLog()).trimEnd().split('\n');

    expect(lines).toEqual(Array.from({ length: MANY_LINES }, (_unused, i) => `line ${i}`));
  });

  it('lands a multi-line write as separate lines and redacts each', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('hunter2');
    log.write('one hunter2\ntwo ghp_abc123\r\nthree');
    await log.close();

    expect(await readLog()).toBe(`one ${REDACTED}\ntwo ${REDACTED}\nthree\n`);
  });

  it('adds no blank line for a trailing newline, and keeps blank lines inside', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('a\n');
    log.write('b\r\n');
    log.write('c\n\nd\n');
    await log.close();

    expect(await readLog()).toBe('a\nb\nc\n\nd\n');
  });

  it('redacts a multi-line secret written in one call', async () => {
    const pem = '-----BEGIN KEY-----\nAAAA\n-----END KEY-----';
    const log = createRunLog({ path: logPath() });

    log.addSecret(pem);
    log.write(`here it is:\n${pem}\nthat was it`);
    await log.close();

    expect(await readLog()).toBe(`here it is:\n${REDACTED}\nthat was it\n`);
  });
});

describe('createRunLog file', () => {
  it('creates the file readable and writable by its owner only', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('hello');
    await log.close();

    const { mode } = await stat(logPath());

    expect(mode & FILE_MODE_MASK).toBe(OWNER_ONLY_MODE);
  });

  it('creates a nested directory that does not exist yet', async () => {
    const nested = join(directory(), 'runs', 'run-1', 'logs', 'run.log');
    const log = createRunLog({ path: nested });

    log.write('hello');
    await log.close();

    expect(await readFile(nested, 'utf8')).toBe('hello\n');
  });

  it('creates the file even when nothing is written', async () => {
    const log = createRunLog({ path: logPath() });

    await log.close();

    expect(await readLog()).toBe('');
  });

  it('appends to a file that already has content', async () => {
    const first = createRunLog({ path: logPath() });

    first.write('one');
    await first.close();

    const second = createRunLog({ path: logPath() });

    second.write('two');
    await second.close();

    expect(await readLog()).toBe('one\ntwo\n');
  });
});

describe('createRunLog close', () => {
  it('has flushed every write by the time close resolves', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('flushed');
    await log.close();

    expect(await readLog()).toBe('flushed\n');
  });

  it('ignores a write after close without throwing', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('before');
    await log.close();

    expect(() => {
      log.write('after');
      log.addSecret('late');
    }).not.toThrow();
    await log.close();

    expect(await readLog()).toBe('before\n');
  });

  it('can be called twice', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('once');
    const first = log.close();
    const second = log.close();

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    await expect(log.close()).resolves.toBeUndefined();
    expect(await readLog()).toBe('once\n');
  });

  it('ignores a write made while close is still flushing', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('queued');
    const closing = log.close();

    log.write('too late');
    await closing;

    expect(await readLog()).toBe('queued\n');
  });
});
