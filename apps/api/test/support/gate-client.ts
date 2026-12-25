import { once } from 'node:events';
import { connect, createServer, type Server, type Socket } from 'node:net';

const HEAD_END = '\r\n\r\n';

export type GateClient = {
  socket: Socket;
  send: (data: string) => void;
  readHead: () => Promise<string>;
  read: (input: { length: number }) => Promise<string>;
  closed: () => Promise<void>;
};

// Reads what the gate sends back as text, and treats a close as the end of the wait.
export const connectClient = async ({ port }: { port: number }): Promise<GateClient> => {
  const socket = connect({ host: '127.0.0.1', port });

  socket.setEncoding('latin1');
  let buffered = '';
  let ended = false;
  const checks = new Set<() => void>();
  const notify = () => [...checks].forEach((check) => check());

  socket.on('data', (chunk: string) => {
    buffered += chunk;
    notify();
  });
  socket.on('close', () => {
    ended = true;
    notify();
  });
  socket.on('error', () => undefined);

  const until = <T>(done: () => T | null): Promise<T> =>
    new Promise((resolve, reject) => {
      const check = () => {
        const result = done();
        if (result !== null) {
          checks.delete(check);
          resolve(result);
          return;
        }
        if (!ended) return;
        checks.delete(check);
        reject(new Error('the connection closed first'));
      };

      checks.add(check);
      check();
    });

  await once(socket, 'connect');
  return {
    socket,
    send: (data) => void socket.write(data, 'latin1'),
    readHead: () =>
      until(() => {
        const end = buffered.indexOf(HEAD_END);
        if (end < 0) return null;
        const head = buffered.slice(0, end);

        buffered = buffered.slice(end + HEAD_END.length);
        return head;
      }),
    read: ({ length }) =>
      until(() => {
        if (buffered.length < length) return null;
        const data = buffered.slice(0, length);

        buffered = buffered.slice(length);
        return data;
      }),
    closed: () => until(() => (ended ? undefined : null)).then(() => undefined),
  };
};

export const startEchoServer = async (): Promise<{ server: Server; port: number }> => {
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.pipe(socket);
  });

  server.listen({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { server, port: address.port };
};
