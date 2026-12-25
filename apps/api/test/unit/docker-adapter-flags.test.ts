import { describe, expect, it } from 'vitest';

import { assertSafe, runArguments } from '../../src/adapters/docker/docker-arguments.ts';
import type { RunContainerInput } from '../../src/entities/container-runner.ts';
import { containerInput } from '../support/container-fixtures.ts';

const NETWORK = 'agent-factory-net-7';
const HARDENING_FLAGS = [
  '--cap-drop',
  'ALL',
  '--security-opt',
  'no-new-privileges',
  '--read-only',
  '--tmpfs',
  '/tmp:rw,exec,mode=1777',
  '--tmpfs',
  '/home/node:rw,uid=1000,gid=1000,mode=0700',
  '--pids-limit',
  '512',
  '--memory',
  '4g',
  '--memory-swap',
  '4g',
  '--cpus',
  '2',
];

const argsFor = (overrides: Partial<RunContainerInput> = {}): string[] =>
  runArguments(containerInput({ network: NETWORK, ...overrides }).input);

const valuesOf = ({ args, flag }: { args: string[]; flag: string }): string[] =>
  args.flatMap((arg, index) => (arg === flag ? [args[index + 1] ?? ''] : []));

describe('runArguments hardening', () => {
  it('puts the hardening flags straight after --user, in order, then the network', () => {
    const args = argsFor();
    const afterUser = args.slice(args.indexOf('--user') + 2);

    expect(afterUser.slice(0, HARDENING_FLAGS.length + 2)).toEqual([
      ...HARDENING_FLAGS,
      '--network',
      NETWORK,
    ]);
  });

  it.each([
    '--cap-drop',
    '--security-opt',
    '--read-only',
    '--pids-limit',
    '--memory',
    '--memory-swap',
    '--cpus',
    '--network',
  ])('has %s exactly once', (flag) => {
    expect(argsFor().filter((arg) => arg === flag)).toHaveLength(1);
  });

  it('has the two tmpfs mounts and nothing else writable', () => {
    expect(valuesOf({ args: argsFor(), flag: '--tmpfs' })).toEqual([
      '/tmp:rw,exec,mode=1777',
      '/home/node:rw,uid=1000,gid=1000,mode=0700',
    ]);
  });

  it('joins the network it is given and no other', () => {
    expect(valuesOf({ args: argsFor(), flag: '--network' })).toEqual([NETWORK]);
  });

  it('mounts no workspace and sets no working directory when there is none', () => {
    const args = argsFor({ workspacePath: null });

    expect(args).not.toContain('-w');
    expect(args).not.toContain('-v');
    expect(args.some((arg) => arg.endsWith(':/workspace'))).toBe(false);
  });

  it('mounts the workspace and sets the working directory when there is one', () => {
    const args = argsFor({ workspacePath: '/tmp/agent-factory-test-workspace' });

    expect(valuesOf({ args, flag: '-v' })).toEqual([
      '/tmp/agent-factory-test-workspace:/workspace',
    ]);
    expect(valuesOf({ args, flag: '-w' })).toEqual(['/workspace']);
  });

  it('adds one more --network for each extra network, after the first', () => {
    const args = argsFor({ extraNetworks: ['bridge'] });

    expect(valuesOf({ args, flag: '--network' })).toEqual([NETWORK, 'bridge']);
  });

  it('names neither bridge nor host-gateway for an agent or a check container', () => {
    const text = JSON.stringify(argsFor());

    expect(text).not.toContain('bridge');
    expect(text).not.toContain('host-gateway');
  });

  it('adds a host entry only when the caller passes one', () => {
    const entry = 'host.docker.internal:host-gateway';

    expect(argsFor()).not.toContain('--add-host');
    expect(valuesOf({ args: argsFor({ addHosts: [entry] }), flag: '--add-host' })).toEqual([entry]);
  });
});

describe('assertSafe networks', () => {
  it.each(['none', 'bridge', NETWORK])('accepts the network %s', (network) => {
    expect(() => {
      assertSafe(containerInput({ network }).input);
    }).not.toThrow();
  });

  it.each(['--privileged', '-bad', 'has space', 'a\nb', 'a=b', ''])(
    'rejects the network %j',
    (network) => {
      expect(() => {
        assertSafe(containerInput({ network }).input);
      }).toThrow(/network/i);
    },
  );

  it('rejects an extra network that is not a plain name', () => {
    expect(() => {
      assertSafe(containerInput({ network: NETWORK, extraNetworks: ['bridge', '-x'] }).input);
    }).toThrow(/network/i);
  });

  it('accepts a missing workspace', () => {
    expect(() => {
      assertSafe(containerInput({ network: NETWORK, workspacePath: null }).input);
    }).not.toThrow();
  });
});
