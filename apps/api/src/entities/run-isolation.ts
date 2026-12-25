// What a run's agent and check containers are given to reach anything: the network they join and
// the variables that point them at the gate. Only the Docker adapters know what either means.
export type RunIsolation = { network: string; env: Record<string, string> };

// Fail-closed: a container given this reaches nothing, so a step that forgot its isolation loses a
// run instead of opening a path.
export const NO_NETWORK_ISOLATION: RunIsolation = { network: 'none', env: {} };

export type RunGate = {
  // `network` is the run's internal network; `env` points its containers at the gate.
  isolation: RunIsolation;
  isAlive: () => Promise<boolean>;
  setHosts: (input: { hosts: string[] }) => Promise<void>;
  refusedCount: () => number;
  close: () => Promise<void>;
};

export type GatePort = {
  // Rejects with a fixed message when the network or the gate cannot start.
  open: (input: {
    runId: number;
    hosts: string[];
    signal: AbortSignal;
    // Called for each refusal the gate reports, with a plain DNS name. It must not throw.
    onRefusedHost: (input: { host: string }) => void;
  }) => Promise<RunGate>;
};
