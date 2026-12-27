export type ContainerLine = { stream: 'stdout' | 'stderr'; line: string };

// Read-only only: a container never writes into the worker's control files.
export type ContainerMount = { hostPath: string; containerPath: string; readOnly: true };

export type RunContainerInput = {
  name: string;
  image: string;
  // Null mounts no workspace and sets no working directory: the gate has none.
  workspacePath: string | null;
  mounts?: ContainerMount[];
  // The janitor finds a container by its labels; build them with containerLabels.
  labels: Record<string, string>;
  // The network the container joins. Required, so none starts on docker's default by omission.
  network: string;
  // Further networks, each another --network: the gate's way onto the host's bridge.
  extraNetworks?: string[];
  // "host:ip" entries for --add-host. Only the gate sets them.
  addHosts?: string[];
  // Values reach the container through the runner's own environment, never through its arguments.
  env: Record<string, string>;
  command: string[];
  // Sent to the command's stdin, then closed. Without it the container has no stdin.
  stdin?: string;
  timeoutMs: number;
  signal: AbortSignal;
  // Called synchronously for each complete line. It must not throw.
  onLine: (input: ContainerLine) => void;
};

export type RunContainerResult = {
  exitCode: number | null;
  timedOut: boolean;
  aborted: boolean;
};

// Runs one throwaway container. It rejects only when the container could not be started.
export type RunContainer = (input: RunContainerInput) => Promise<RunContainerResult>;
