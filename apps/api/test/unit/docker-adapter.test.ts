import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { HARDENING_ARGUMENTS } from '../../src/adapters/docker/docker-hardening.ts';
import {
  CONTAINER_IMAGE,
  CONTAINER_NETWORK,
  CONTAINER_NAME,
  WORKSPACE_PATH,
  containerInput,
} from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const SECRET = 'sk-ant-api03-very-secret-value';

const fake = useFakeDocker();
const runContainer = () => createRunContainer({ dockerBinary: fake.binary() });

describe('createRunContainer argv and environment', () => {
  it('runs one throwaway container with the fixed flags, one --env NAME per entry, then the command', async () => {
    const { input } = containerInput({
      env: { ANTHROPIC_API_KEY: SECRET, OTHER_NAME: 'other-value' },
      command: ['claude', '-p', 'a prompt with spaces', '--flag', 'it\'s "quoted"'],
    });

    await runContainer()(input);

    const [call] = await fake.calls();

    expect(call?.command).toBe('run');
    expect(call?.args).toEqual([
      '--rm',
      '--name',
      CONTAINER_NAME,
      '--user',
      '1000:1000',
      ...HARDENING_ARGUMENTS,
      '--network',
      CONTAINER_NETWORK,
      '-v',
      `${WORKSPACE_PATH}:/workspace`,
      '-w',
      '/workspace',
      '--env',
      'ANTHROPIC_API_KEY',
      '--env',
      'OTHER_NAME',
      CONTAINER_IMAGE,
      'claude',
      '-p',
      'a prompt with spaces',
      '--flag',
      'it\'s "quoted"',
    ]);
  });

  it('sends stdin whole and keeps the container stdin open for it', async () => {
    await fake.configure({ config: { recordStdin: true } });
    const stdin = 'ы'.repeat(100_000);

    await runContainer()(containerInput({ stdin }).input);

    const [call] = await fake.calls();

    expect(await fake.stdin()).toBe(stdin);
    expect(call?.args).toContain('--interactive');
  });

  it('passes env values through the child environment and never through argv', async () => {
    await fake.configure({ config: { recordEnv: ['ANTHROPIC_API_KEY', 'OTHER_NAME'] } });
    const { input } = containerInput({
      env: { ANTHROPIC_API_KEY: SECRET, OTHER_NAME: 'other-value' },
    });

    await runContainer()(input);

    const [call] = await fake.calls();

    expect(call?.env).toEqual({ ANTHROPIC_API_KEY: SECRET, OTHER_NAME: 'other-value' });
    expect(JSON.stringify(call?.args)).not.toContain(SECRET);
    expect(JSON.stringify(call?.args)).not.toContain('other-value');
    expect(
      call?.args
        .filter((arg) => !HARDENING_ARGUMENTS.includes(arg))
        .some((arg) => arg.includes('=')),
    ).toBe(false);
  });

  it('adds no --env flag when the environment is empty', async () => {
    await runContainer()(containerInput().input);

    const [call] = await fake.calls();

    expect(call?.args).not.toContain('--env');
  });

  it('returns the exit code and neither flag for a container that ran to the end', async () => {
    await fake.configure({ config: { exitCode: 3 } });

    const result = await runContainer()(containerInput().input);

    expect(result).toEqual({ exitCode: 3, timedOut: false, aborted: false });
  });

  it('returns exit code 0 as 0, not as a missing code', async () => {
    const result = await runContainer()(containerInput().input);

    expect(result).toEqual({ exitCode: 0, timedOut: false, aborted: false });
  });
});

describe('createRunContainer refuses unsafe input before spawning', () => {
  it.each([
    { label: 'a relative path', workspacePath: 'relative/path' },
    { label: 'an empty path', workspacePath: '' },
    { label: 'a path with a colon', workspacePath: '/tmp/a:/etc' },
    { label: 'a path with a newline', workspacePath: '/tmp/a\n/etc' },
    { label: 'a path with a carriage return', workspacePath: '/tmp/a\r/etc' },
    { label: 'a path with a NUL', workspacePath: '/tmp/a\u0000b' },
  ])('rejects $label', async ({ workspacePath }) => {
    await expect(runContainer()(containerInput({ workspacePath }).input)).rejects.toThrow(
      /workspace/i,
    );
    expect(await fake.calls()).toEqual([]);
  });

  it.each([
    { label: 'an equals sign (which would put the value in argv)', name: 'KEY=value' },
    { label: 'a space', name: 'A KEY' },
    { label: 'a leading digit', name: '1KEY' },
    { label: 'nothing', name: '' },
  ])('rejects an environment variable name with $label', async ({ name }) => {
    const { input } = containerInput({ env: { [name]: SECRET } });
    const rejection = runContainer()(input);

    await expect(rejection).rejects.toThrow(/environment variable name/i);
    await expect(rejection).rejects.not.toThrow(SECRET);
    expect(await fake.calls()).toEqual([]);
  });

  it.each(['', '-rf', 'a b', 'a/b', '../x'])('rejects the container name %j', async (name) => {
    await expect(runContainer()(containerInput({ name }).input)).rejects.toThrow(/container name/i);
    expect(await fake.calls()).toEqual([]);
  });
});

describe('createRunContainer when docker cannot start', () => {
  it('rejects with an error that names the binary and carries no environment value', async () => {
    const missing = join(fake.directory(), 'no-such-docker');
    const { input } = containerInput({ env: { ANTHROPIC_API_KEY: SECRET } });
    const rejection = createRunContainer({ dockerBinary: missing })(input);

    await expect(rejection).rejects.toThrow(missing);
    await expect(rejection).rejects.toBeInstanceOf(Error);
    await expect(rejection).rejects.not.toThrow(SECRET);
  });

  it('rejects the same way for a binary that is not on the PATH', async () => {
    const { input } = containerInput({ env: { ANTHROPIC_API_KEY: SECRET } });
    const rejection = createRunContainer({ dockerBinary: 'docker-binary-that-does-not-exist' })(
      input,
    );

    await expect(rejection).rejects.toThrow('docker-binary-that-does-not-exist');
  });
});
