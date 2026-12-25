import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { startGate } from '../../src/gate/gate-server.ts';
import { connectClient, startEchoServer } from '../support/gate-client.ts';

const ALLOWED = 'allowed.test';
const OTHER = 'other.test';
const REQUEST_TIMEOUT_MS = 100;
const HOSTS_FILE_WAIT_MS = 60;
const OVERSIZED_HEADER_BYTES = 70_000;

type Gate = Awaited<ReturnType<typeof startGate>>;
type Echo = Awaited<ReturnType<typeof startEchoServer>>;

let echo: Echo;
let gate: Gate;
let directory: string;
let hostsFile: string;
let refused: string[];

const setHosts = ({ hosts }: { hosts: string[] }) => writeFile(hostsFile, hosts.join('\n'));
const connectLine = ({ target }: { target: string }) =>
  `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'gate-server-'));
  hostsFile = join(directory, 'hosts');
  refused = [];
  echo = await startEchoServer();
  await setHosts({ hosts: [ALLOWED] });
  gate = await startGate({
    modelUpstream: `127.0.0.1:${echo.port}`,
    hostsFile,
    modelPort: 0,
    connectPort: 0,
    onRefused: ({ host }) => refused.push(host),
    resolve: () => Promise.resolve(['127.0.0.1']),
    isPublic: () => true,
    targetPort: echo.port,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    hostsFileWaitMs: HOSTS_FILE_WAIT_MS,
  });
});

afterEach(async () => {
  await gate.close();
  echo.server.close();
  await rm(directory, { recursive: true, force: true });
});

const connectTo = async ({ target }: { target: string }) => {
  const client = await connectClient({ port: gate.connectPort });

  client.send(connectLine({ target }));
  return client;
};

describe('the model port', () => {
  it('forwards bytes to the upstream and back', async () => {
    const client = await connectClient({ port: gate.modelPort });

    client.send('hello');
    expect(await client.read({ length: 5 })).toBe('hello');
  });
});

describe('the CONNECT port', () => {
  it('tunnels a listed name on 443', async () => {
    const client = await connectTo({ target: `${ALLOWED}:443` });

    expect(await client.readHead()).toBe('HTTP/1.1 200 Connection Established');
    client.send('ping');
    expect(await client.read({ length: 4 })).toBe('ping');
  });

  it('forwards bytes a client sent in the same write as its request', async () => {
    const client = await connectClient({ port: gate.connectPort });

    client.send(`${connectLine({ target: `${ALLOWED}:443` })}early`);
    expect(await client.readHead()).toBe('HTTP/1.1 200 Connection Established');
    expect(await client.read({ length: 5 })).toBe('early');
  });

  it('answers 403 for a name that is not listed and reports it once', async () => {
    const first = await connectTo({ target: `${OTHER}:443` });

    expect(await first.readHead()).toBe('HTTP/1.1 403 Forbidden');
    await first.closed();
    const second = await connectTo({ target: `${OTHER}:443` });

    expect(await second.readHead()).toBe('HTTP/1.1 403 Forbidden');
    expect(refused).toEqual([OTHER]);
  });

  it.each([
    [`${ALLOWED}:80`, 'HTTP/1.1 403 Forbidden'],
    [`${ALLOWED}`, 'HTTP/1.1 400 Bad Request'],
    ['127.0.0.1:443', 'HTTP/1.1 400 Bad Request'],
  ])('refuses %s without asking the owner', async (target, status) => {
    const client = await connectTo({ target });

    expect(await client.readHead()).toBe(status);
    expect(refused).toEqual([]);
  });

  it('answers 502 when the connection to the target fails', async () => {
    echo.server.close();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const client = await connectTo({ target: `${ALLOWED}:443` });

    expect(await client.readHead()).toBe('HTTP/1.1 502 Bad Gateway');
  });

  it('reads the hosts file again for every request', async () => {
    const before = await connectTo({ target: `${OTHER}:443` });

    expect(await before.readHead()).toBe('HTTP/1.1 403 Forbidden');
    await setHosts({ hosts: [ALLOWED, OTHER] });
    const after = await connectTo({ target: `${OTHER}:443` });

    expect(await after.readHead()).toBe('HTTP/1.1 200 Connection Established');
  });

  it('refuses everything when the hosts file is missing', async () => {
    await rm(hostsFile);
    const client = await connectTo({ target: `${ALLOWED}:443` });

    expect(await client.readHead()).toBe('HTTP/1.1 403 Forbidden');
  });

  // Docker's file sharing on macOS shows a replaced file as missing for a moment.
  it('waits for a hosts file that is briefly missing', async () => {
    await rm(hostsFile);
    const client = await connectTo({ target: `${ALLOWED}:443` });

    setTimeout(() => void setHosts({ hosts: [ALLOWED] }), HOSTS_FILE_WAIT_MS / 2);

    expect(await client.readHead()).toBe('HTTP/1.1 200 Connection Established');
  });

  describe('hostile input', () => {
    const expectStillServing = async () => {
      const client = await connectTo({ target: `${ALLOWED}:443` });

      expect(await client.readHead()).toBe('HTTP/1.1 200 Connection Established');
    };

    it('answers 400 to a request that is not CONNECT', async () => {
      const client = await connectClient({ port: gate.connectPort });

      client.send('GET http://allowed.test/ HTTP/1.1\r\nHost: allowed.test\r\n\r\n');
      expect(await client.readHead()).toBe('HTTP/1.1 400 Bad Request');
      await expectStillServing();
    });

    it('answers 431 to a header block past the size cap, before any timeout', async () => {
      const client = await connectClient({ port: gate.connectPort });

      client.send(`CONNECT ${ALLOWED}:443 HTTP/1.1\r\nX: ${'a'.repeat(OVERSIZED_HEADER_BYTES)}`);
      expect(await client.readHead()).toBe('HTTP/1.1 431 Request Header Fields Too Large');
      await client.closed();
      await expectStillServing();
    });

    it.each([
      ['sends nothing', ''],
      ['stops half way through its request', 'CONNECT allowed.test:443 HTTP/1.1\r\nHost:'],
    ])('closes a client that %s', async (_case, sent) => {
      const client = await connectClient({ port: gate.connectPort });

      if (sent) client.send(sent);
      await client.closed();
      await expectStillServing();
    });
  });
});

describe('close', () => {
  it('ends an open tunnel and stops listening', async () => {
    const client = await connectTo({ target: `${ALLOWED}:443` });

    await client.readHead();
    const port = gate.connectPort;

    await gate.close();
    await client.closed();
    await expect(connectClient({ port })).rejects.toThrow();
  });

  it('can be called twice', async () => {
    await gate.close();
    await expect(gate.close()).resolves.toBeUndefined();
  });
});
