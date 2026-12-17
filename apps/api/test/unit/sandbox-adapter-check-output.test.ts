import { describe, expect, it } from 'vitest';

import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { CHECK_OUTPUT_TAIL_CHARACTERS } from '../../src/entities/run-constants.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { fakeRunContainer, printing } from '../support/fake-run-container.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';
import { checkInput } from '../support/sandbox-check-fixtures.ts';

describe('createSandbox.runCheck output tail', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('returns stdout and stderr in arrival order, stderr with the log prefix', async () => {
    const { runContainer } = fakeRunContainer({
      script: printing({
        lines: [
          { stream: 'stdout', line: 'running tests' },
          { stream: 'stderr', line: 'warning: slow' },
          { stream: 'stdout', line: '' },
          { stream: 'stdout', line: 'FAIL' },
        ],
      }),
    });
    const { input } = checkInput();

    const { rawOutputTail } = await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(
      input,
    );

    expect(rawOutputTail).toBe('running tests\n[stderr] warning: slow\n\nFAIL');
  });

  it('returns the last characters of 12 000 printed on one line, and the log gets them all', async () => {
    const printed = '0123456789'.repeat(1_200);
    const { runContainer } = fakeRunContainer({
      script: printing({ lines: [{ stream: 'stdout', line: printed }] }),
    });
    const { input, written } = checkInput();

    const { rawOutputTail } = await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(
      input,
    );

    expect(rawOutputTail).toHaveLength(CHECK_OUTPUT_TAIL_CHARACTERS);
    expect(rawOutputTail).toBe(printed.slice(-CHECK_OUTPUT_TAIL_CHARACTERS));
    expect(written).toStrictEqual([printed]);
  });

  it('returns the last characters of 12 000 printed over many lines, cut through a line', async () => {
    const letters = 'abcdefghijkl';
    const lines = [...letters].map((letter) => letter.repeat(1_000));
    const { runContainer } = fakeRunContainer({
      script: printing({ lines: lines.map((line) => ({ stream: 'stdout', line })) }),
    });
    const { input, written } = checkInput();

    const { rawOutputTail } = await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(
      input,
    );

    expect(rawOutputTail).toHaveLength(CHECK_OUTPUT_TAIL_CHARACTERS);
    expect(rawOutputTail.endsWith(`\n${'l'.repeat(1_000)}`)).toBe(true);
    expect(rawOutputTail.startsWith('c')).toBe(true);
    expect(rawOutputTail).toBe(lines.join('\n').slice(-CHECK_OUTPUT_TAIL_CHARACTERS));
    expect(written).toStrictEqual(lines);
  });

  it('keeps the tail of a check that printed far more than it can hold', async () => {
    const lines = Array.from({ length: 5_000 }, (_unused, index) => `line ${index}`);
    const { runContainer } = fakeRunContainer({
      script: printing({ lines: lines.map((line) => ({ stream: 'stdout', line })) }),
    });
    const { input } = checkInput();

    const { rawOutputTail } = await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(
      input,
    );

    expect(rawOutputTail).toBe(lines.join('\n').slice(-CHECK_OUTPUT_TAIL_CHARACTERS));
  });

  it('is empty for a check that printed nothing', async () => {
    const { runContainer } = fakeRunContainer();

    const { rawOutputTail } = await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(
      checkInput().input,
    );

    expect(rawOutputTail).toBe('');
  });
});
