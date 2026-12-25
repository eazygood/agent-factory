import { describe, expect, it } from 'vitest';

import { createRunContainer } from '../../src/adapters/docker/docker-adapter.ts';
import { HARDENING_ARGUMENTS } from '../../src/adapters/docker/docker-hardening.ts';
import type { RunContainerInput } from '../../src/entities/container-runner.ts';
import {
  CONTAINER_IMAGE,
  CONTAINER_NAME,
  CONTAINER_NETWORK,
  WORKSPACE_PATH,
  containerInput,
} from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const CONTROL_HOST_PATH = '/tmp/agent-factory-test-control';
const CONTROL_MOUNT: NonNullable<RunContainerInput['mounts']>[number] = {
  hostPath: CONTROL_HOST_PATH,
  containerPath: '/run/factory',
  readOnly: true,
};
const ADD_HOST = 'host.docker.internal:host-gateway';

const fake = useFakeDocker();
const runContainer = () => createRunContainer({ dockerBinary: fake.binary() });

describe('createRunContainer labels, read-only mounts and extra hosts', () => {
  it('adds --label, -v host:/run/factory:ro and --add-host in that order, rejects a label value with a line break and a mount path with ":"', async () => {
    const { input } = containerInput({
      labels: { 'agent-factory.run': '7', 'agent-factory.worker': 'worker-1:a=b' },
      mounts: [CONTROL_MOUNT],
      addHosts: [ADD_HOST],
    });

    await runContainer()(input);

    const [call] = await fake.calls();

    expect(call?.args).toEqual([
      '--rm',
      '--name',
      CONTAINER_NAME,
      '--label',
      'agent-factory.run=7',
      '--label',
      'agent-factory.worker=worker-1:a=b',
      '--user',
      '1000:1000',
      ...HARDENING_ARGUMENTS,
      '--network',
      CONTAINER_NETWORK,
      '-v',
      `${WORKSPACE_PATH}:/workspace`,
      '-v',
      `${CONTROL_HOST_PATH}:/run/factory:ro`,
      '--add-host',
      ADD_HOST,
      '-w',
      '/workspace',
      CONTAINER_IMAGE,
      'claude',
      '-p',
      'hello',
    ]);

    const lineBreak = containerInput({ labels: { 'agent-factory.run': '7\n--privileged' } });
    const colon = containerInput({ mounts: [{ ...CONTROL_MOUNT, hostPath: '/tmp/a:/etc' }] });

    await expect(runContainer()(lineBreak.input)).rejects.toThrow(/label value/i);
    await expect(runContainer()(colon.input)).rejects.toThrow(/mount path/i);
    expect(await fake.calls()).toHaveLength(1);
  });

  it('adds none of them when the input has none', async () => {
    await runContainer()(containerInput().input);

    const [call] = await fake.calls();

    expect(call?.args).not.toContain('--label');
    expect(call?.args).not.toContain('--add-host');
    expect(call?.args.filter((arg) => arg === '-v')).toHaveLength(1);
  });

  it.each([
    { label: 'a relative host path', mount: { ...CONTROL_MOUNT, hostPath: 'relative/control' } },
    { label: 'a host path with a newline', mount: { ...CONTROL_MOUNT, hostPath: '/tmp/a\n/etc' } },
    { label: 'a host path with a NUL', mount: { ...CONTROL_MOUNT, hostPath: '/tmp/a\u0000b' } },
    { label: 'a relative container path', mount: { ...CONTROL_MOUNT, containerPath: 'run' } },
    { label: 'a container path with a colon', mount: { ...CONTROL_MOUNT, containerPath: '/a:rw' } },
  ])('rejects $label before spawning', async ({ mount }) => {
    await expect(runContainer()(containerInput({ mounts: [mount] }).input)).rejects.toThrow(
      /mount path/i,
    );
    expect(await fake.calls()).toEqual([]);
  });

  it.each([
    { label: 'an empty key', key: '' },
    { label: 'a key that starts with a dash', key: '--privileged' },
    { label: 'a key with an equals sign', key: 'a=b' },
    { label: 'a key with a space', key: 'a b' },
  ])('rejects a label with $label before spawning', async ({ key }) => {
    const { input } = containerInput({ labels: { [key]: 'x' } });

    await expect(runContainer()(input)).rejects.toThrow(/label key/i);
    expect(await fake.calls()).toEqual([]);
  });

  it.each(['a\nb', 'a\rb', 'a\u0000b'])(
    'rejects the label value %j before spawning, without quoting it',
    async (value) => {
      const rejection = runContainer()(
        containerInput({ labels: { 'agent-factory.run': value } }).input,
      );

      await expect(rejection).rejects.toThrow(/label value/i);
      await expect(rejection).rejects.not.toThrow(value);
      expect(await fake.calls()).toEqual([]);
    },
  );
});
