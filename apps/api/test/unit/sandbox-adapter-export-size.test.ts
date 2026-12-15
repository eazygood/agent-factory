import { describe, expect, it } from 'vitest';

import { MAX_BASE64_CHARS } from '../../src/adapters/patch-collector.ts';
import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { EXPORT_PATCH_MAX_BYTES } from '../../src/entities/run-constants.ts';
import { fakeRunContainer } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { exportInput, printingPatch } from '../support/sandbox-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

const TOO_LARGE = 'The patch is larger than the size limit';
const BASE64_LINE = 'A'.repeat(76);
const MEBIBYTE = 1_048_576;
const RUNAWAY_LINES = 3 * Math.ceil(MAX_BASE64_CHARS / BASE64_LINE.length);

// Prints base64 lines until the container's signal is aborted, as a runaway export would.
const runaway = ({ obeysAbort }: { obeysAbort: boolean }) => {
  const delivered = { chars: 0 };
  const script = (input: Parameters<ReturnType<typeof fakeRunContainer>['runContainer']>[0]) => {
    for (let sent = 0; sent < RUNAWAY_LINES; sent += 1) {
      if (obeysAbort && input.signal.aborted) {
        return { exitCode: null, timedOut: false, aborted: true };
      }

      input.onLine({ stream: 'stdout', line: BASE64_LINE });
      delivered.chars += BASE64_LINE.length;
    }

    return { exitCode: 0, timedOut: false, aborted: false };
  };

  return { delivered, script };
};

describe('createSandbox.exportPatch size cap', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('accepts a patch of exactly the cap', async () => {
    const { runContainer } = printingPatch({ bytes: Buffer.alloc(EXPORT_PATCH_MAX_BYTES, 'a') });

    const exported = await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
      exportInput(),
    );

    expect(exported).toHaveLength(EXPORT_PATCH_MAX_BYTES);
  });

  it('rejects a patch one byte over the cap, which still fits the base64 allowance', async () => {
    const bytes = Buffer.alloc(EXPORT_PATCH_MAX_BYTES + 1, 'a');
    const { runContainer } = printingPatch({ bytes });

    expect(bytes.toString('base64')).toHaveLength(MAX_BASE64_CHARS);
    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput()),
    ).rejects.toThrow(TOO_LARGE);
  });

  it('aborts the container as soon as the output passes the cap, and rejects once it ends', async () => {
    const { delivered, script } = runaway({ obeysAbort: true });
    const { runContainer, inputs } = fakeRunContainer({ script });
    const controller = new AbortController();

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
        exportInput({ signal: controller.signal }),
      ),
    ).rejects.toThrow(TOO_LARGE);

    expect(inputs[0]?.signal.aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);
    expect(delivered.chars).toBeGreaterThan(MAX_BASE64_CHARS);
    expect(delivered.chars).toBeLessThan(MAX_BASE64_CHARS + MEBIBYTE);
  });

  it('still rejects when the container ignores the abort and keeps printing', async () => {
    const { delivered, script } = runaway({ obeysAbort: false });
    const { runContainer } = fakeRunContainer({ script });

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput()),
    ).rejects.toThrow(TOO_LARGE);
    expect(delivered.chars).toBeGreaterThan(2 * MAX_BASE64_CHARS);
  });
});
