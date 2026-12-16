import type { ModelAccessHost } from '../../src/entities/run-ports.ts';
import type { PortCall } from './fake-run-ports.ts';

export type FakeModelProxy = ModelAccessHost & { started: () => boolean; stopped: () => boolean };

type Hooks = {
  // Shared with fakeRunPorts, so a test can say whether the proxy stopped before or after a port call.
  calls?: PortCall[];
  startGate?: Promise<void>;
  startError?: Error;
  stopError?: Error;
  onStop?: () => Promise<void>;
};

export const fakeModelProxy = ({
  calls = [],
  startGate = Promise.resolve(),
  startError,
  stopError,
  onStop = () => Promise.resolve(),
}: Hooks = {}): FakeModelProxy => {
  let started = false;
  let stopped = false;

  return {
    started: () => started,
    stopped: () => stopped,
    start: async () => {
      calls.push({ name: 'proxy.start', input: undefined });
      await startGate;

      if (startError !== undefined) {
        throw startError;
      }

      started = true;
    },
    stop: async () => {
      calls.push({ name: 'proxy.stop', input: undefined });
      await onStop();

      if (stopError !== undefined) {
        throw stopError;
      }

      stopped = true;
    },
  };
};
