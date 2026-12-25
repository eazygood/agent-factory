import { once } from 'node:events';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { networkInterfaces } from 'node:os';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { AGENT_IMAGE } from '../../src/entities/run-constants.ts';
import {
  connectScript,
  describeIfDocker,
  docker,
  onBridge,
  openTestGate,
  runInAgent,
  STUB_MODEL_BODY,
  type TestGate,
} from './docker-support.ts';

const HOST = 'registry.npmjs.org';

const askProxy = (target: string): string =>
  `const proxy = new URL(process.env.HTTPS_PROXY);
   const s = require('node:net').connect(Number(proxy.port), proxy.hostname, () =>
     s.write('CONNECT ${target} HTTP/1.1\\r\\n\\r\\n'));
   s.once('data', (data) => { console.log(String(data).split('\\r\\n')[0]); process.exit(0); });
   setTimeout(() => process.exit(1), 20000);`;

const lanAddress = (): string | undefined =>
  Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find(({ family, internal }) => family === 'IPv4' && !internal)?.address;

describeIfDocker('a run container behind the gate', () => {
  let test: TestGate;
  let listener: Server;
  let port: number;

  const run = (script: string) =>
    runInAgent({ isolation: test.gate.isolation, command: ['node', '-e', script] });
  // A 502 here means the gate could not resolve or reach the allowed name: see testing.md.
  const statusFor = async (target: string) => (await run(askProxy(target))).output;

  beforeAll(async () => {
    listener = createServer((socket) => socket.end());
    listener.listen({ host: '0.0.0.0', port: 0 });
    await once(listener, 'listening');
    port = (listener.address() as AddressInfo).port;
    test = await openTestGate({ hosts: [] });
  });

  afterAll(async () => {
    await test?.close();
    listener?.close();
  });

  it('cannot reach a port on the host', async () => {
    const gateway = await onBridge(
      `require('node:dns').lookup('host.docker.internal', (_e, a) => console.log(a))`,
    );
    const addresses = ['host.docker.internal', gateway, lanAddress()].filter(Boolean) as string[];

    // The control: an unisolated container does reach it, so a refusal below means something.
    await expect(onBridge(connectScript({ host: gateway, port }))).resolves.toBe('');
    for (const host of addresses) {
      expect((await run(connectScript({ host, port }))).exitCode, host).toBe(1);
    }
  });

  it('cannot reach the Docker host through its own network gateway', async () => {
    const id = await docker([
      ...['run', '--rm', '--detach', '--network', 'host', AGENT_IMAGE, 'node', '-e'],
      `const s = require('node:net').createServer((c) => c.end());
       s.listen(0, () => console.log(s.address().port))`,
    ]);

    try {
      await expect.poll(() => docker(['logs', id])).not.toBe('');
      const listening = Number(await docker(['logs', id]));
      const subnet = await docker([
        ...['network', 'inspect', '--format', '{{(index .IPAM.Config 0).Subnet}}'],
        test.gate.isolation.network,
      ]);
      const host = subnet.replace(/\d+\/\d+$/, '1');
      const bridgeGateway = await docker([
        ...['network', 'inspect', '--format', '{{(index .IPAM.Config 0).Gateway}}', 'bridge'],
      ]);

      await expect(onBridge(connectScript({ host: bridgeGateway, port: listening }))).resolves.toBe(
        '',
      );
      expect((await run(connectScript({ host, port: listening }))).exitCode).toBe(1);
    } finally {
      await docker(['kill', id]);
    }
  });

  it('cannot reach a container on another network', async () => {
    const id = await docker([
      ...['run', '--rm', '--detach', AGENT_IMAGE, 'node', '-e'],
      `require('node:net').createServer((s) => s.end()).listen(5432)`,
    ]);

    try {
      const host = await docker([
        ...['inspect', '--format', '{{.NetworkSettings.Networks.bridge.IPAddress}}', id],
      ]);

      await expect(onBridge(connectScript({ host, port: 5432 }))).resolves.toBe('');
      expect((await run(connectScript({ host, port: 5432 }))).exitCode).toBe(1);
    } finally {
      await docker(['kill', id]);
    }
  });

  it('cannot reach the internet directly', async () => {
    expect((await run(connectScript({ host: '1.1.1.1', port: 443 }))).exitCode).toBe(1);
  });

  it('reaches the model proxy through the gate', async () => {
    const { output } = await run(
      `fetch(process.env.ANTHROPIC_BASE_URL).then((r) => r.text()).then(console.log)`,
    );

    expect(output).toBe(STUB_MODEL_BODY);
  });

  it('is refused every host while the list is empty, then only the listed one passes', async () => {
    await expect(statusFor(`${HOST}:443`)).resolves.toContain('403');
    expect(test.refused).toContain(HOST);

    await test.gate.setHosts({ hosts: [HOST] });

    await expect(statusFor(`${HOST}:443`)).resolves.toContain('200');
    await expect(statusFor('example.com:443')).resolves.toContain('403');
    await expect(statusFor(`${HOST}:80`)).resolves.toContain('403');
  });

  it('is refused a listed name that resolves to a private address', async () => {
    await test.gate.setHosts({ hosts: ['localhost', 'host.docker.internal'] });

    await expect(statusFor('localhost:443')).resolves.toContain('403');
    await expect(statusFor('host.docker.internal:443')).resolves.toContain('403');
  });
});
