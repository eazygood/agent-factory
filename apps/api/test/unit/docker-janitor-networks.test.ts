import { describe, expect, it, vi } from 'vitest';

import { createDockerJanitor } from '../../src/adapters/docker/docker-janitor-adapter.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const { instanceId } = CONTAINER_OWNER;
const fake = useFakeDocker();
const janitor = () =>
  createDockerJanitor({
    instanceId,
    dockerBinary: fake.binary(),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  });

describe('createDockerJanitor, networks', () => {
  it('lists only this instance and parses run and worker ids', async () => {
    await fake.configure({
      config: { networkList: 'agent-factory-net-7-ab|7|worker-a1b2\n' },
    });

    expect(await janitor().listManagedNetworks()).toEqual([
      { name: 'agent-factory-net-7-ab', runId: 7, workerId: 'worker-a1b2' },
    ]);
    expect((await fake.calls())[0]?.args).toEqual([
      'ls',
      '--filter',
      `label=agent-factory.instance=${instanceId}`,
      '--format',
      '{{.Name}}|{{.Label "agent-factory.run-id"}}|{{.Label "agent-factory.worker-id"}}',
    ]);
  });

  it('removes managed networks', async () => {
    await janitor().removeNetworks({ names: ['agent-factory-net-7-ab'] });

    expect((await fake.calls())[0]).toMatchObject({
      command: 'network',
      args: ['rm', 'agent-factory-net-7-ab'],
    });
  });

  it('refuses a name the worker never gives, and removes nothing', async () => {
    await expect(
      janitor().removeNetworks({ names: ['agent-factory-net-7-ab', 'bridge'] }),
    ).rejects.toMatchObject({ code: 'UNMANAGED_CONTAINER_NAME' });

    expect(await fake.calls()).toEqual([]);
  });
});
