import {
  GATE_CONNECT_PORT,
  GATE_HOSTS_FILE_ENV,
  GATE_MODEL_PORT,
  GATE_MODEL_UPSTREAM_ENV,
  GATE_READY_LINE,
  refusalLine,
} from '../entities/gate-protocol.ts';
import { startGate } from './gate-server.ts';

const requiredEnv = ({ name }: { name: string }): string => {
  const value = process.env[name];
  if (value) return value;
  console.error(`${name} is not set`);
  process.exit(1);
};

// Only the ready line and one refusal line per unlisted name go to stdout: the worker reads
// them, and a name is printed only after it passed the plain-DNS-name rule.
const gate = await startGate({
  modelUpstream: requiredEnv({ name: GATE_MODEL_UPSTREAM_ENV }),
  hostsFile: requiredEnv({ name: GATE_HOSTS_FILE_ENV }),
  modelPort: GATE_MODEL_PORT,
  connectPort: GATE_CONNECT_PORT,
  onRefused: ({ host }) => console.log(refusalLine({ host })),
});

console.log(GATE_READY_LINE);

const stop = (): void => {
  void gate.close().then(() => process.exit(0));
};

process.on('SIGTERM', stop);
process.on('SIGINT', stop);
