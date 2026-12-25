import type { GatePort, RunGate } from '../../src/entities/run-isolation.ts';

export const FAKE_GATE_URL = 'http://gate:8080';
export const FAKE_GATE_ISOLATION = {
  network: 'agent-factory-net-fake',
  env: { ANTHROPIC_BASE_URL: FAKE_GATE_URL },
};

export type FakeGate = {
  port: GatePort;
  opened: Parameters<GatePort['open']>[0][];
  hostLists: string[][];
  closed: () => number;
  // The gate container exits on its own.
  die: () => void;
};

export const fakeGate = ({
  openError,
  refused = 0,
}: { openError?: Error; refused?: number } = {}): FakeGate => {
  const opened: FakeGate['opened'] = [];
  const hostLists: string[][] = [];
  let closed = 0;
  let alive = true;

  const gate: RunGate = {
    isolation: FAKE_GATE_ISOLATION,
    isAlive: () => Promise.resolve(alive),
    setHosts: ({ hosts }) => {
      hostLists.push(hosts);
      return Promise.resolve();
    },
    refusedCount: () => refused,
    close: () => {
      closed += 1;
      return Promise.resolve();
    },
  };

  return {
    port: {
      open: (input) => {
        opened.push(input);
        return openError ? Promise.reject(openError) : Promise.resolve(gate);
      },
    },
    opened,
    hostLists,
    closed: () => closed,
    die: () => {
      alive = false;
    },
  };
};
