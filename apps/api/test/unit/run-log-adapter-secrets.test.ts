import { describe, expect, it } from 'vitest';

import { createRunLog } from '../../src/adapters/run-log-adapter.ts';
import { useRunLogDirectory } from '../support/run-log-directory.ts';

const REDACTED = '[REDACTED]';

const { logPath, readLog } = useRunLogDirectory();

describe('createRunLog secrets', () => {
  it('redacts a secret added after earlier writes in every later line', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('starting, no secret known yet');
    log.write('mid-run line');
    log.addSecret('ghs_installation-token-value');
    log.write('push to https://x-access-token:ghs_installation-token-value@github.com/o/r');
    log.write('again ghs_installation-token-value');
    log.write('\nsplit ghs_installation-token-value\nover lines');
    await log.close();

    const content = await readLog();

    expect(content).not.toContain('installation-token-value');
    expect(content).toBe(
      [
        'starting, no secret known yet',
        'mid-run line',
        `push to https://x-access-token:${REDACTED}@github.com/o/r`,
        `again ${REDACTED}`,
        '',
        `split ${REDACTED}`,
        'over lines',
        '',
      ].join('\n'),
    );
  });

  it('does not rewrite a line that was written before the secret was known', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('early late-secret');
    log.addSecret('late-secret');
    log.write('later late-secret');
    await log.close();

    expect(await readLog()).toBe(`early late-secret\nlater ${REDACTED}\n`);
  });

  it('applies every secret added over time', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('first-secret');
    log.write('a first-secret second-secret');
    log.addSecret('second-secret');
    log.write('b first-secret second-secret');
    await log.close();

    expect(await readLog()).toBe(`a ${REDACTED} second-secret\nb ${REDACTED} ${REDACTED}\n`);
  });

  it('ignores an empty or duplicate secret', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('');
    log.addSecret('   ');
    log.addSecret('dup-secret');
    log.addSecret('dup-secret');
    log.write('some dup-secret text');
    await log.close();

    expect(await readLog()).toBe(`some ${REDACTED} text\n`);
  });

  it('matches a secret with regex metacharacters literally', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('p.*+?()[]{}|^$\\w');
    log.write('x p.*+?()[]{}|^$\\w y pAAAA');
    await log.close();

    expect(await readLog()).toBe(`x ${REDACTED} y pAAAA\n`);
  });

  it('redacts the token patterns without a registered secret', async () => {
    const log = createRunLog({ path: logPath() });

    log.write('sk-ant-api03-xyz ghp_abc github_pat_def');
    await log.close();

    expect(await readLog()).toBe(`${REDACTED} ${REDACTED} ${REDACTED}\n`);
  });
});

describe('createRunLog redact', () => {
  it('replaces a registered secret in a text, as write does', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('sk-ant-xyz');
    log.write('key sk-ant-xyz');
    await log.close();

    expect(log.redact('key sk-ant-xyz')).toBe(`key ${REDACTED}`);
    expect(`${log.redact('key sk-ant-xyz')}\n`).toBe(await readLog());
  });

  it('applies a custom secret and a token pattern to a multi-line text', () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('custom-secret-value');

    expect(log.redact('a custom-secret-value\nb ghp_abc\nc plain')).toBe(
      `a ${REDACTED}\nb ${REDACTED}\nc plain`,
    );
  });

  it('uses the secrets known at the call, not the ones added later', () => {
    const log = createRunLog({ path: logPath() });
    const before = log.redact('late-secret');

    log.addSecret('late-secret');

    expect(before).toBe('late-secret');
    expect(log.redact('late-secret')).toBe(REDACTED);
  });

  it('still redacts after the log is closed, because it touches no disk', async () => {
    const log = createRunLog({ path: logPath() });

    log.addSecret('closed-secret');
    await log.close();

    expect(log.redact('x closed-secret')).toBe(`x ${REDACTED}`);
  });
});
