import { describe, expect, it } from 'vitest';

import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import type { RunContainerResult } from '../../src/entities/container-runner.ts';
import { fakeRunContainer, printing, stdout } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { BASE_COMMIT, SESSION_CHECKOUT_PATH, exportInput } from '../support/sandbox-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

describe(
  'createSandbox.exportPatch base commit validation',
  { timeout: REAL_GIT_TEST_TIMEOUT_MS },
  () => {
    it.each([
      ['an option', '--output=/etc/passwd'],
      ['too short', 'a1b2c3d'],
      ['upper case', BASE_COMMIT.toUpperCase()],
      ['a shell separator', `${BASE_COMMIT.slice(0, 20)};${BASE_COMMIT.slice(21)}`],
      ['a trailing newline', `${BASE_COMMIT}\n`],
      ['a ref name', 'HEAD'],
      ['empty', ''],
      ['41 characters', `${BASE_COMMIT}a`],
    ])(
      'refuses a base commit that is %s before any container starts',
      async (_name, baseCommit) => {
        const { runContainer, inputs } = fakeRunContainer();

        await expect(
          createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
            exportInput({ baseCommit }),
          ),
        ).rejects.toThrow('The base commit is not a full object name');
        expect(inputs).toHaveLength(0);
      },
    );

    it('does not repeat the rejected value in the message', async () => {
      const { runContainer } = fakeRunContainer();
      const rejection = createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
        exportInput({ baseCommit: '--secret-option' }),
      );

      await expect(rejection).rejects.not.toThrow('secret-option');
    });
  },
);

const CONTAINER_TEXT = 'ghp_containerSecret0123456789 /home/node/.ssh/id_rsa';
const VALID_PATCH = Buffer.from('diff --git a/x b/x\n+one\n', 'utf8').toString('base64');

const ended = (overrides: Partial<RunContainerResult>): RunContainerResult => ({
  exitCode: 0,
  timedOut: false,
  aborted: false,
  ...overrides,
});

// Prints the container's text on both streams, so a message that echoed either would show it.
const noisy = ({ patch, result }: { patch: string; result: RunContainerResult }) =>
  printing({
    lines: [{ stream: 'stderr', line: CONTAINER_TEXT }, ...stdout({ lines: [patch] })],
    result,
  });

const base64Of = (bytes: number[]) => Buffer.from(bytes).toString('base64');

describe('createSandbox.exportPatch failures', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it.each([
    ['exits 2', VALID_PATCH, ended({ exitCode: 2 }), 'The patch export command failed'],
    [
      'exits with no code',
      VALID_PATCH,
      ended({ exitCode: null }),
      'The patch export command failed',
    ],
    [
      'times out',
      VALID_PATCH,
      ended({ exitCode: null, timedOut: true }),
      'The patch export timed out',
    ],
    ['times out and exits 0', VALID_PATCH, ended({ timedOut: true }), 'The patch export timed out'],
    ['is reported stopped', VALID_PATCH, ended({ aborted: true }), 'The patch export was stopped'],
    [
      'prints plain text',
      'not base64 at all!',
      ended({}),
      'The patch export did not return base64',
    ],
    [
      'prints base64 without padding',
      'QUJDRA',
      ended({}),
      'The patch export did not return base64',
    ],
    [
      'prints padding in the middle',
      'QQ==QQ==',
      ended({}),
      'The patch export did not return base64',
    ],
    ['prints padding first', '=QUJ', ended({}), 'The patch export did not return base64'],
    ['prints a space inside', 'QU JD', ended({}), 'The patch export did not return base64'],
    [
      'prints a lone 0xff byte',
      base64Of([0x64, 0xff, 0x0a]),
      ended({}),
      'The patch is not valid UTF-8',
    ],
    [
      'prints a cut multibyte',
      base64Of([0x61, 0xe2, 0x82]),
      ended({}),
      'The patch is not valid UTF-8',
    ],
    ['prints an overlong form', base64Of([0xc0, 0xaf]), ended({}), 'The patch is not valid UTF-8'],
  ])('rejects with fixed text when the container %s', async (_name, patch, result, message) => {
    const { runContainer } = fakeRunContainer({ script: noisy({ patch, result }) });

    const rejection = await createSandbox({ runContainer, ...CONTAINER_OWNER })
      .exportPatch(exportInput())
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).message).toBe(message);
    expect((rejection as Error).message).not.toContain('ghp_');
    expect((rejection as Error).message).not.toContain(SESSION_CHECKOUT_PATH);
    expect((rejection as Error).message).not.toContain(BASE_COMMIT);
  });

  it('rejects when the caller stops the run, even if the container exited 0 with a patch', async () => {
    const controller = new AbortController();
    const { runContainer } = fakeRunContainer({
      script: () => {
        controller.abort();

        return ended({});
      },
    });

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
        exportInput({ signal: controller.signal }),
      ),
    ).rejects.toThrow('The patch export was stopped');
  });

  it('propagates a container that could not be started', async () => {
    const failure = new Error('Could not run docker: ENOENT');
    const { runContainer } = fakeRunContainer({ script: () => Promise.reject(failure) });

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput()),
    ).rejects.toBe(failure);
  });
});
