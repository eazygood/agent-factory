import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runArguments } from '../../src/adapters/docker/docker-arguments.ts';
import { createMountCheck } from '../../src/adapters/docker/mount-check-adapter.ts';
import { CONTAINER_OWNER, containerInput } from '../support/container-fixtures.ts';
import { useFakeDocker, type FakeDockerConfig } from '../support/fake-docker.ts';
import { waitFor } from '../support/wait-for.ts';

const CANARY = 'docker-stderr-canary-5e1f';
const SHORT_TIMEOUT_MS = 300;
const WAIT = { timeoutMs: 5_000, intervalMs: 10 };
const TOKEN = /agent-factory-mount-check-([0-9a-f]+)/;

const fake = useFakeDocker();
let root = '';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mount-check-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Not created by the test: the check makes it, as the workspace adapter would.
const workspacesDir = () => join(root, 'workspaces');

const check = ({ timeoutMs, dir = workspacesDir() }: { timeoutMs?: number; dir?: string } = {}) =>
  createMountCheck({
    workspacesDir: dir,
    ...CONTAINER_OWNER,
    dockerBinary: fake.binary(),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }).check();

const failureOf = async (promise: Promise<void>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as (Error & { code?: unknown }) | null;

const leftBehind = async () => readdir(workspacesDir()).catch(() => []);

describe('createMountCheck', () => {
  it('passes when the container sees the sentinel, and removes the sentinel afterwards', async () => {
    await fake.configure({ config: { emulateMounts: true } });

    await check();

    const [call, ...rest] = await fake.calls();
    const token = TOKEN.exec(call?.args.join(' ') ?? '')?.[1] ?? '';
    const hostDir = join(workspacesDir(), `mount-check-${token}`);

    expect(rest).toEqual([]);
    expect(token).toMatch(/^[0-9a-f]{16}$/);
    expect(call).toEqual({
      command: 'run',
      args: [
        '--rm',
        '--pull',
        'never',
        '--name',
        `agent-factory-mount-check-${token}`,
        '--label',
        'agent-factory.managed=1',
        '--label',
        `agent-factory.instance=${CONTAINER_OWNER.instanceId}`,
        '--label',
        `agent-factory.worker-id=${CONTAINER_OWNER.workerId}`,
        '--user',
        '1000:1000',
        '--network',
        'none',
        '-v',
        `${hostDir}:/run/factory:ro`,
        '--entrypoint',
        'test',
        'agent-factory-agent:2',
        '-s',
        `/run/factory/sentinel-${token}`,
      ],
      env: {},
    });
    expect(await leftBehind()).toEqual([]);
  });

  it('mounts its directory with the same argument the agent gets for its control directory', async () => {
    await fake.configure({ config: { emulateMounts: true } });
    await check();

    const [call] = await fake.calls();
    const mountSpec = call?.args[call.args.indexOf('-v') + 1] ?? '';
    const [hostPath = ''] = mountSpec.split(':');
    const { input } = containerInput({
      mounts: [{ hostPath, containerPath: '/run/factory', readOnly: true }],
    });

    expect(runArguments(input).join(' ')).toContain(`-v ${mountSpec} `);
  });

  it.each<{ reason: string; config: FakeDockerConfig; code: string }>([
    {
      reason: 'the container cannot see the sentinel',
      config: { output: [{ stream: 'stderr', text: `${CANARY}\n` }], exitCode: 1 },
      code: 'SENTINEL_NOT_VISIBLE',
    },
    {
      reason: 'docker fails, as for a missing image',
      config: { output: [{ stream: 'stderr', text: `No such image: ${CANARY}\n` }], exitCode: 125 },
      code: '125',
    },
  ])('rejects with a code and no docker text when $reason', async ({ config, code }) => {
    await fake.configure({ config });

    const failure = await failureOf(check());

    expect(failure).toBeInstanceOf(Error);
    expect(failure?.code).toBe(code);
    expect(failure?.message).not.toContain(CANARY);
    expect(failure?.message).not.toContain(root);
    expect(await leftBehind()).toEqual([]);
  });

  it('rejects with ENOENT when there is no docker binary, and still removes the sentinel', async () => {
    const failure = await failureOf(
      createMountCheck({
        workspacesDir: workspacesDir(),
        ...CONTAINER_OWNER,
        dockerBinary: join(fake.directory(), 'no-such-docker'),
      }).check(),
    );

    expect(failure?.code).toBe('ENOENT');
    expect(await leftBehind()).toEqual([]);
  });

  it('gives up after its timeout, kills its container and removes the sentinel', async () => {
    await fake.configure({ config: { hang: true } });

    const failure = await failureOf(check({ timeoutMs: SHORT_TIMEOUT_MS }));

    expect(failure?.code).toBe('ETIMEDOUT');
    expect(await leftBehind()).toEqual([]);
    await waitFor({ check: async () => (await fake.killedContainer()) !== null, ...WAIT });
    expect(await fake.killedContainer()).toMatch(TOKEN);
  });

  it('refuses a workspaces directory docker would read as two mounts, before writing anything', async () => {
    const failure = await failureOf(check({ dir: join(root, 'a:b') }));

    expect(failure).toBeInstanceOf(Error);
    expect(await fake.calls()).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  });
});
