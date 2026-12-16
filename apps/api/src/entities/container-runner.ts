export type ContainerLine = { stream: 'stdout' | 'stderr'; line: string };

// Read-only only: a container never writes into the worker's control files.
export type ContainerMount = { hostPath: string; containerPath: string; readOnly: true };

export type RunContainerInput = {
  name: string;
  image: string;
  workspacePath: string;
  mounts?: ContainerMount[];
  // The janitor finds a container by its labels; build them with containerLabels.
  labels: Record<string, string>;
  // "host:ip" entries for --add-host, such as "host.docker.internal:host-gateway".
  addHosts?: string[];
  // Values reach the container through the runner's own environment, never through its arguments.
  env: Record<string, string>;
  command: string[];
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
