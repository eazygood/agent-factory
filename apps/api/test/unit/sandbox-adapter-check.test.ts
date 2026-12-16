import { describe, expect, it } from 'vitest';

import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { AGENT_IMAGE } from '../../src/entities/run-constants.ts';
import type { SandboxPort } from '../../src/entities/run-ports.ts';
import { fakeRunContainer, printing } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

const SESSION_CHECKOUT_PATH = '/work/run-4/claim-1/session';
const RUN_ID = 4;
const CHECK_TIMEOUT_MS = 90_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const checkInput = (overrides: Partial<Parameters<SandboxPort['runCheck']>[0]> = {}) => {
  const written: string[] = [];

  return {
    written,
    input: {
      runId: RUN_ID,
      sessionCheckoutPath: SESSION_CHECKOUT_PATH,
      command: 'pnpm test && echo "done; ok"',
      timeoutMs: CHECK_TIMEOUT_MS,
      signal: new AbortController().signal,
      writeLog: (line: string) => {
        written.push(line);
      },
      ...overrides,
    },
  };
};

describe('createSandbox.runCheck container input', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('runs the check in the agent image on the checkout, with no environment at all', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const { input } = checkInput();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(input);

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      image: AGENT_IMAGE,
      workspacePath: SESSION_CHECKOUT_PATH,
      timeoutMs: CHECK_TIMEOUT_MS,
    });
    expect(inputs[0]?.env).toStrictEqual({});
    expect(inputs[0]?.signal).toBe(input.signal);
  });

  it('passes the command to sh -c as one argument, untouched', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const { input } = checkInput();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(input);

    expect(inputs[0]?.command).toStrictEqual(['sh', '-c', 'pnpm test && echo "done; ok"']);
  });

  it('gives each container a prefixed, unique name', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const sandbox = createSandbox({ runContainer, ...CONTAINER_OWNER });

    await sandbox.runCheck(checkInput().input);
    await sandbox.runCheck(checkInput().input);

    const [first, second] = inputs.map((input) => input.name);

    expect(first).toMatch(new RegExp(`^agent-factory-check-${UUID}$`));
    expect(second).toMatch(new RegExp(`^agent-factory-check-${UUID}$`));
    expect(first).not.toBe(second);
  });
});

describe('createSandbox.runCheck output and result', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('writes stdout lines as they are and stderr lines with the [stderr] prefix, in order', async () => {
    const { runContainer } = fakeRunContainer({
      script: printing({
        lines: [
          { stream: 'stdout', line: 'running tests' },
          { stream: 'stderr', line: 'warning: slow' },
          { stream: 'stdout', line: '' },
          { stream: 'stderr', line: '' },
        ],
      }),
    });
    const { input, written } = checkInput();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(input);

    expect(written).toStrictEqual(['running tests', '[stderr] warning: slow', '', '[stderr] ']);
  });

  it.each([
    ['0', { exitCode: 0, timedOut: false, aborted: false }, { exitCode: 0, timedOut: false }],
    ['1', { exitCode: 1, timedOut: false, aborted: false }, { exitCode: 1, timedOut: false }],
    [
      'null',
      { exitCode: null, timedOut: false, aborted: false },
      { exitCode: null, timedOut: false },
    ],
    [
      'a timeout',
      { exitCode: null, timedOut: true, aborted: false },
      { exitCode: null, timedOut: true },
    ],
    [
      'a stop',
      { exitCode: null, timedOut: false, aborted: true },
      { exitCode: null, timedOut: false },
    ],
  ])(
    'maps a container that ended with %s to exitCode and timedOut only',
    async (_name, result, expected) => {
      const { runContainer } = fakeRunContainer({ script: () => result });

      await expect(
        createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(checkInput().input),
      ).resolves.toStrictEqual(expected);
    },
  );

  it('propagates a container that could not be started', async () => {
    const failure = new Error('Could not run docker: ENOENT');
    const { runContainer } = fakeRunContainer({ script: () => Promise.reject(failure) });

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).runCheck(checkInput().input),
    ).rejects.toBe(failure);
  });
});
