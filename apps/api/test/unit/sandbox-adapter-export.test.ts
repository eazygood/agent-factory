import { describe, expect, it } from 'vitest';

import { createSandbox } from '../../src/adapters/sandbox-adapter.ts';
import { AGENT_IMAGE, EXPORT_PATCH_TIMEOUT_MS } from '../../src/entities/run-constants.ts';
import { base64Lines, fakeRunContainer, printing, stdout } from '../support/fake-run-container.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import {
  BASE_COMMIT,
  SESSION_CHECKOUT_PATH,
  exportInput,
  printingPatch,
} from '../support/sandbox-fixtures.ts';
import { REAL_GIT_TEST_TIMEOUT_MS } from '../support/git-fixtures.ts';

const SHA256_COMMIT = '0123456789abcdef'.repeat(4);
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SAFE_DIRECTORY = ['-c', 'safe.directory=/workspace'];

describe('createSandbox.exportPatch container input', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('runs one container in the agent image on the checkout, with no environment at all', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const input = exportInput();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(input);

    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      image: AGENT_IMAGE,
      workspacePath: SESSION_CHECKOUT_PATH,
      timeoutMs: EXPORT_PATCH_TIMEOUT_MS,
    });
    expect(inputs[0]?.env).toStrictEqual({});
  });

  it('names each export container uniquely under its own prefix', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const sandbox = createSandbox({ runContainer, ...CONTAINER_OWNER });

    await sandbox.exportPatch(exportInput());
    await sandbox.exportPatch(exportInput());

    const [first, second] = inputs.map((input) => input.name);

    expect(first).toMatch(new RegExp(`^agent-factory-export-${UUID}$`));
    expect(second).toMatch(new RegExp(`^agent-factory-export-${UUID}$`));
    expect(first).not.toBe(second);
  });

  it('hands the base commit over as its own argument, never inside the script', async () => {
    const { runContainer, inputs } = fakeRunContainer();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput());

    const command = inputs[0]?.command ?? [];
    const script = command[2] ?? '';

    expect(command).toHaveLength(5);
    expect(command.slice(0, 2)).toStrictEqual(['sh', '-c']);
    expect(command.slice(3)).toStrictEqual(['sh', BASE_COMMIT]);
    expect(script).not.toContain(BASE_COMMIT);
    expect(script).toContain('"$1" --');
  });

  it('stages everything and diffs the index, binary and with no external driver', async () => {
    const { runContainer, inputs } = fakeRunContainer();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput());

    const script = inputs[0]?.command[2] ?? '';
    const safe = SAFE_DIRECTORY.join(' ');

    expect(script).toContain(`git ${safe} add -A`);
    expect(script).toContain(
      `git ${safe} diff --cached --binary --no-ext-diff --no-textconv "$1" -- > /tmp/agent-factory.patch`,
    );
    expect(script).toMatch(/base64 \/tmp\/agent-factory\.patch$/u);
    expect(script.split('&&')).toHaveLength(3);
  });

  it('puts safe.directory behind -c, before the subcommand, in both git calls', async () => {
    const { runContainer, inputs } = fakeRunContainer();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput());

    const calls = (inputs[0]?.command[2] ?? '').split('&&').slice(0, 2);

    calls.forEach((call) => {
      expect(call.trim().split(/\s+/u).slice(0, 4)).toStrictEqual([
        'git',
        ...SAFE_DIRECTORY,
        expect.stringMatching(/^(add|diff)$/u),
      ]);
    });
  });

  it('forwards the caller signal to the container', async () => {
    const { runContainer, inputs } = fakeRunContainer();
    const controller = new AbortController();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
      exportInput({ signal: controller.signal }),
    );
    controller.abort();

    expect(inputs[0]?.signal.aborted).toBe(true);
  });

  it.each([BASE_COMMIT, SHA256_COMMIT])('accepts the object name %s', async (baseCommit) => {
    const { runContainer, inputs } = fakeRunContainer();

    await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
      exportInput({ baseCommit }),
    );

    expect(inputs[0]?.command[4]).toBe(baseCommit);
  });
});

describe('createSandbox.exportPatch output', { timeout: REAL_GIT_TEST_TIMEOUT_MS }, () => {
  it('returns a patch with CRLF, a binary hunk and no final newline byte for byte', async () => {
    const patch = Buffer.from(
      [
        'diff --git a/a.txt b/a.txt\r\n',
        'index 83db48f..bf2a7cd 100644\r\n',
        '--- a/a.txt\r\n+++ b/a.txt\r\n',
        '@@ -1 +1 @@\r\n-café\r\n+naïve ✓\r\n',
        'diff --git a/b.bin b/b.bin\n',
        'GIT binary patch\nliteral 3\nKcmZRz0RR6000mG\n\n',
        '\\ No newline at end of file',
      ].join(''),
      'utf8',
    );
    const { runContainer } = printingPatch({ bytes: patch });

    const exported = await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
      exportInput(),
    );

    expect(Buffer.from(exported, 'utf8').equals(patch)).toBe(true);
    expect(exported.endsWith('No newline at end of file')).toBe(true);
    expect(exported).toContain('\r\n');
  });

  it('reads a patch that spans many 76-column base64 lines', async () => {
    const patch = Buffer.from(`diff --git a/x b/x\n${'+line of text\n'.repeat(5_000)}`, 'utf8');
    const { runContainer } = printingPatch({ bytes: patch });

    const exported = await createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(
      exportInput(),
    );

    expect(exported).toBe(patch.toString('utf8'));
  });

  it('returns an empty string for no output and a clean exit', async () => {
    const { runContainer } = fakeRunContainer();

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput()),
    ).resolves.toBe('');
  });

  it('ignores stderr, so a git warning cannot corrupt the patch', async () => {
    const patch = Buffer.from('diff --git a/x b/x\n+one\n', 'utf8');
    const { runContainer } = fakeRunContainer({
      script: printing({
        lines: [
          { stream: 'stderr', line: 'warning: in the working copy of x, LF will be replaced' },
          ...stdout({ lines: base64Lines({ bytes: patch }) }),
        ],
      }),
    });

    await expect(
      createSandbox({ runContainer, ...CONTAINER_OWNER }).exportPatch(exportInput()),
    ).resolves.toBe(patch.toString('utf8'));
  });
});
