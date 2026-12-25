import type { Socket } from 'node:net';

// Both sides stay half-open so one side finishing sending does not cut the other's reply;
// pipe passes the end along, and a close or an error on either side takes both down.
export const joinSockets = ({ first, second }: { first: Socket; second: Socket }): void => {
  first.pipe(second);
  second.pipe(first);
  const closeBoth = (): void => {
    first.destroy();
    second.destroy();
  };

  first.on('close', closeBoth);
  second.on('close', closeBoth);
  first.on('error', closeBoth);
  second.on('error', closeBoth);
};
