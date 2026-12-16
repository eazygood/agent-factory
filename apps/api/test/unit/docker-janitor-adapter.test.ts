import { describe, expect, it, vi } from 'vitest';

import { createDockerJanitor } from '../../src/adapters/docker/docker-janitor-adapter.ts';
import { CONTAINER_OWNER } from '../support/container-fixtures.ts';
import { useFakeDocker } from '../support/fake-docker.ts';

const { instanceId } = CONTAINER_OWNER;
const LIST_FORMAT =
  '{{.Names}}|{{.Label "agent-factory.run-id"}}|{{.Label "agent-factory.worker-id"}}';
const LISTING = [
  'agent-factory-agent-aaa|7|worker-a1b2',
  'agent-factory-check-bbb|8|worker-a1b2',
  'agent-factory-export-ccc||',
  'agent-factory-agent-ddd|seven|Worker_X',
  'agent-factory-agent-eee|9007199254740993|worker-z',
  'agent-factory-agent-fff|-3|worker-z',
  'agent-factory-agent-ggg|12|worker|with|pipes',
];
const SECRET = 'ghs_secret_from_docker_stderr';

const fake = useFakeDocker();

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const janitor = ({ logger = silentLogger() }: { logger?: ReturnType<typeof silentLogger> } = {}) =>
  createDockerJanitor({ instanceId, dockerBinary: fake.binary(), logger });

describe('createDockerJanitor.listManaged', () => {
  it('lists only this instance and parses run and worker ids', async () => {
    await fake.configure({ config: { output: [{ text: `${LISTING.join('\n')}\n\n` }] } });

    const containers = await janitor().listManaged();

    expect(containers).toEqual([
      { name: 'agent-factory-agent-aaa', runId: 7, workerId: 'worker-a1b2' },
      { name: 'agent-factory-check-bbb', runId: 8, workerId: 'worker-a1b2' },
      { name: 'agent-factory-export-ccc', runId: null, workerId: null },
      { name: 'agent-factory-agent-ddd', runId: null, workerId: null },
      { name: 'agent-factory-agent-eee', runId: null, workerId: 'worker-z' },
      { name: 'agent-factory-agent-fff', runId: null, workerId: 'worker-z' },
      { name: 'agent-factory-agent-ggg', runId: null, workerId: null },
    ]);
    expect(await fake.calls()).toEqual([
      {
        command: 'ps',
        args: [
          '-a',
          '--filter',
          `label=agent-factory.instance=${instanceId}`,
          '--format',
          LIST_FORMAT,
        ],
        env: {},
      },
    ]);
  });

  it('lists nothing when docker prints nothing', async () => {
    expect(await janitor().listManaged()).toEqual([]);
  });

  it.each(['', 'a b', '0123456789ab --filter label=x', 'a\nb', '-v'])(
    'refuses to be built for the instance id %j, before it can list anything',
    (badId) => {
      expect(() =>
        createDockerJanitor({
          instanceId: badId,
          dockerBinary: fake.binary(),
          logger: silentLogger(),
        }),
      ).toThrow(/instance id/i);
    },
  );
});

describe('createDockerJanitor.remove', () => {
  it('rm -f gets fixed argv and names validated by CONTAINER_NAME', async () => {
    const logger = silentLogger();
    const names = [
      'agent-factory-agent-aaa',
      '-v',
      '--privileged',
      'two words',
      'semi;colon',
      'line\nbreak',
      '',
      'agent-factory-check-bbb',
    ];

    await janitor({ logger }).remove({ names });

    expect(await fake.calls()).toEqual([
      {
        command: 'rm',
        args: ['-f', 'agent-factory-agent-aaa', 'agent-factory-check-bbb'],
        env: {},
      },
    ]);
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      { skipped: 6 },
      'skipped container names that are not docker names',
    );
  });

  it('does not call docker for an empty list or for names that all fail validation', async () => {
    await janitor().remove({ names: [] });
    await janitor().remove({ names: ['-f', 'a b'] });

    expect(await fake.calls()).toEqual([]);
  });

  it.each([
    'agent-factory-postgres-1',
    'postgres',
    'agent-factory-agentx',
    'x-agent-factory-agent-1',
  ])(
    'refuses the whole call, before docker runs, for a name the factory never gives: %j',
    async (name) => {
      const failure = (await janitor()
        .remove({ names: ['agent-factory-agent-aaa', name] })
        .catch((error: unknown) => error)) as Error & { code?: unknown };

      expect(failure).toBeInstanceOf(Error);
      expect(failure.code).toBe('UNMANAGED_CONTAINER_NAME');
      expect(failure.message).not.toContain(name);
      expect(await fake.calls()).toEqual([]);
    },
  );

  it('removes every kind of container the worker starts', async () => {
    const names = [
      'agent-factory-agent-a',
      'agent-factory-check-b',
      'agent-factory-export-c',
      'agent-factory-mount-check-d',
    ];

    await janitor().remove({ names });

    expect(await fake.calls()).toEqual([{ command: 'rm', args: ['-f', ...names], env: {} }]);
  });
});

describe('createDockerJanitor when docker fails', () => {
  it.each([
    { action: 'list', run: () => janitor().listManaged() },
    { action: 'remove', run: () => janitor().remove({ names: ['agent-factory-agent-aaa'] }) },
  ])(
    '$action rejects with a fixed message and the exit code, never docker output',
    async ({ run }) => {
      await fake.configure({
        config: { output: [{ stream: 'stderr', text: `denied: ${SECRET}\n` }], exitCode: 125 },
      });

      const failure = (await run().catch((error: unknown) => error)) as Error & { code?: unknown };

      expect(failure).toBeInstanceOf(Error);
      expect(failure.code).toBe('125');
      expect(failure.message).not.toContain(SECRET);
      expect(failure.message).not.toContain('agent-factory-agent-aaa');
    },
  );

  it('carries the spawn error code when there is no docker binary', async () => {
    const missing = createDockerJanitor({
      instanceId,
      dockerBinary: `${fake.directory()}/no-such-docker`,
      logger: silentLogger(),
    });
    const failure = (await missing.listManaged().catch((error: unknown) => error)) as Error & {
      code?: unknown;
    };

    expect(failure.code).toBe('ENOENT');
  });
});
