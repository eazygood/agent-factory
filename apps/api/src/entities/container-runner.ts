export type ContainerLine = { stream: 'stdout' | 'stderr'; line: string };

export type RunContainerInput = {
  name: string;
  image: string;
  workspacePath: string;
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
