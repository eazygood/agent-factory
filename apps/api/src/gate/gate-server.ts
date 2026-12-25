import { lookup } from 'node:dns/promises';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { GATE_ALLOWED_PORT } from '../entities/gate-protocol.ts';
import { handleConnectSocket, type ConnectConfig } from './gate-connect.ts';
import {
  BIND_HOST,
  HOSTS_FILE_WAIT_MS,
  MAX_CONNECTIONS,
  MAX_REPORTED_HOSTS,
  REQUEST_TIMEOUT_MS,
} from './gate-limits.ts';
import { joinSockets } from './gate-sockets.ts';

// resolve, isPublic, targetPort, requestTimeoutMs and hostsFileWaitMs exist so a test can point
// the gate at a loopback server and shorten its waits; gate-main.ts leaves all five unset.
export type GateOptions = {
  modelUpstream: string;
  hostsFile: string;
  modelPort: number;
  connectPort: number;
  onRefused: (input: { host: string }) => void;
  resolve?: (host: string) => Promise<string[]>;
  isPublic?: (address: string) => boolean;
  targetPort?: number;
  requestTimeoutMs?: number;
  hostsFileWaitMs?: number;
};

export type GateHandle = {
  modelPort: number;
  connectPort: number;
  close: () => Promise<void>;
};

const resolveWithDns = async (host: string): Promise<string[]> =>
  (await lookup(host, { all: true })).map(({ address }) => address);

const parseUpstream = ({ upstream }: { upstream: string }): { host: string; port: number } => {
  const split = upstream.lastIndexOf(':');
  return { host: upstream.slice(0, split), port: Number(upstream.slice(split + 1)) };
};

const listen = async ({ server, port }: { server: Server; port: number }): Promise<number> => {
  server.listen({ host: BIND_HOST, port });
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
};

export const startGate = async (options: GateOptions): Promise<GateHandle> => {
  const upstream = parseUpstream({ upstream: options.modelUpstream });
  const reported = new Set<string>();
  const config: ConnectConfig = {
    hostsFile: options.hostsFile,
    requestTimeoutMs: options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS,
    hostsFileWaitMs: options.hostsFileWaitMs ?? HOSTS_FILE_WAIT_MS,
    targetPort: options.targetPort ?? GATE_ALLOWED_PORT,
    resolve: options.resolve ?? resolveWithDns,
    isPublic: options.isPublic,
    onRefused: ({ host }) => {
      if (reported.has(host) || reported.size >= MAX_REPORTED_HOSTS) return;
      reported.add(host);
      options.onRefused({ host });
    },
  };

  const sockets = new Set<Socket>();
  const track = ({ server }: { server: Server }): void => {
    server.maxConnections = MAX_CONNECTIONS;
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
  };

  const modelServer = createServer({ allowHalfOpen: true }, (socket) => {
    joinSockets({
      first: socket,
      second: connect({ ...upstream, allowHalfOpen: true }),
    });
  });
  const connectServer = createServer({ allowHalfOpen: true }, (socket) =>
    handleConnectSocket({ socket, config }),
  );

  track({ server: modelServer });
  track({ server: connectServer });

  const [modelPort, connectPort] = await Promise.all([
    listen({ server: modelServer, port: options.modelPort }),
    listen({ server: connectServer, port: options.connectPort }),
  ]);

  const close = async (): Promise<void> => {
    const stopped = [modelServer, connectServer]
      .filter((server) => server.listening)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve())));

    sockets.forEach((socket) => socket.destroy());
    await Promise.all(stopped);
  };
  return { modelPort, connectPort, close };
};
