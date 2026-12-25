import { readFile } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

import { HOSTS_FILE_POLL_MS, REQUEST_HEAD_MAX_BYTES } from './gate-limits.ts';
import { decideConnect, parseHostsFile, type ConnectRefusal } from './gate-rules.ts';
import { joinSockets } from './gate-sockets.ts';

export type ConnectConfig = {
  hostsFile: string;
  requestTimeoutMs: number;
  hostsFileWaitMs: number;
  targetPort: number;
  resolve: (host: string) => Promise<string[]>;
  isPublic?: (address: string) => boolean;
  onRefused: (input: { host: string }) => void;
};

const HEAD_END = Buffer.from('\r\n\r\n');
const CONNECT_LINE = /^CONNECT (\S+) HTTP\/1\.[01]$/;

const STATUS_TEXT = {
  200: 'Connection Established',
  400: 'Bad Request',
  403: 'Forbidden',
  431: 'Request Header Fields Too Large',
  502: 'Bad Gateway',
} as const;

const STATUS_BY_REFUSAL: Record<ConnectRefusal, keyof typeof STATUS_TEXT> = {
  bad_target: 400,
  port: 403,
  not_listed: 403,
  private_address: 403,
  unresolved: 502,
};

const statusLine = ({ status }: { status: keyof typeof STATUS_TEXT }): string =>
  `HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\n\r\n`;

const refuse = ({ socket, status }: { socket: Socket; status: keyof typeof STATUS_TEXT }): void => {
  socket.end(statusLine({ status }), () => socket.destroy());
};

// A missing or unreadable file is an empty list: the gate fails closed.
const readAllowedHosts = async ({
  hostsFile,
  hostsFileWaitMs,
}: Pick<ConnectConfig, 'hostsFile' | 'hostsFileWaitMs'>): Promise<string[]> => {
  const deadline = Date.now() + hostsFileWaitMs;

  for (;;) {
    const text = await readFile(hostsFile, 'utf8').catch(() => null);

    if (text !== null) return parseHostsFile({ text });
    if (Date.now() >= deadline) return [];
    await sleep(HOSTS_FILE_POLL_MS);
  }
};

const openTunnel = ({
  socket,
  address,
  early,
  config,
}: {
  socket: Socket;
  address: string;
  early: Buffer;
  config: ConnectConfig;
}): void => {
  const target = connect({ host: address, port: config.targetPort, allowHalfOpen: true });

  target.once('error', () => refuse({ socket, status: 502 }));
  target.once('connect', () => {
    target.removeAllListeners('error');
    socket.setTimeout(0);
    socket.write(statusLine({ status: 200 }));
    if (early.length > 0) target.write(early);
    joinSockets({ first: socket, second: target });
  });
  socket.once('close', () => target.destroy());
};

const serve = async ({
  socket,
  head,
  early,
  config,
}: {
  socket: Socket;
  head: string;
  early: Buffer;
  config: ConnectConfig;
}): Promise<void> => {
  const match = CONNECT_LINE.exec(head.split('\r\n', 1)[0] ?? '');
  if (!match?.[1]) return refuse({ socket, status: 400 });

  const decision = await decideConnect({
    target: match[1],
    allowedHosts: await readAllowedHosts(config),
    resolve: config.resolve,
    isPublic: config.isPublic,
  });
  if (socket.destroyed) return;
  if (!decision.allowed) {
    // Allowing a name cannot fix a wrong port or a private address, so only an unlisted
    // name is worth the owner's attention.
    if (decision.reason === 'not_listed' && decision.host) {
      config.onRefused({ host: decision.host });
    }
    return refuse({ socket, status: STATUS_BY_REFUSAL[decision.reason] });
  }
  openTunnel({ socket, address: decision.address, early, config });
};

export const handleConnectSocket = ({
  socket,
  config,
}: {
  socket: Socket;
  config: ConnectConfig;
}): void => {
  socket.setTimeout(config.requestTimeoutMs);
  socket.on('timeout', () => socket.destroy());
  socket.on('error', () => socket.destroy());
  let received = Buffer.alloc(0);
  const onData = (chunk: Buffer): void => {
    received = Buffer.concat([received, chunk]);
    const end = received.indexOf(HEAD_END);
    const headLength = end < 0 ? received.length : end;
    if (headLength > REQUEST_HEAD_MAX_BYTES) {
      socket.off('data', onData);
      return refuse({ socket, status: 431 });
    }
    if (end < 0) return;
    socket.off('data', onData);
    socket.pause();
    const early = received.subarray(end + HEAD_END.length);
    const head = received.subarray(0, end).toString('latin1');

    serve({ socket, head, early, config }).catch(() => socket.destroy());
  };

  socket.on('data', onData);
};
