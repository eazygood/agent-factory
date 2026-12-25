export const LABEL_MANAGED = 'agent-factory.managed';
export const LABEL_INSTANCE = 'agent-factory.instance';
export const LABEL_RUN_ID = 'agent-factory.run-id';
export const LABEL_WORKER_ID = 'agent-factory.worker-id';

// 64 is the width of the runs.worker_id column. The janitor reads the label back with this too.
export const WORKER_ID_PATTERN = /^[a-z0-9-]{1,64}$/;

// What instanceIdOf produces: 12 lowercase hex characters, so it can never read as a docker flag.
export const INSTANCE_ID_PATTERN = /^[0-9a-f]{12}$/;

// Every container the worker starts is named with one of these. The janitor removes no other
// name, so a stray label cannot get, say, the Postgres container removed.
export const CONTAINER_NAME_PREFIXES = {
  agent: 'agent-factory-agent-',
  check: 'agent-factory-check-',
  export: 'agent-factory-export-',
  mountCheck: 'agent-factory-mount-check-',
  gate: 'agent-factory-gate-',
  // A network, not a container: the janitor matches it by the same rule.
  network: 'agent-factory-net-',
} as const;

export const hasManagedNamePrefix = ({ name }: { name: string }): boolean =>
  Object.values(CONTAINER_NAME_PREFIXES).some((prefix) => name.startsWith(prefix));

// The worker's start-up mount check works for no run, so it has no run id. The janitor reads a
// missing run id as an orphan, so a check container that outlived its worker gets removed.
export const mountCheckLabels = ({
  instanceId,
  workerId,
}: {
  instanceId: string;
  workerId: string;
}): Record<string, string> => ({
  [LABEL_MANAGED]: '1',
  [LABEL_INSTANCE]: instanceId,
  [LABEL_WORKER_ID]: workerId,
});

// The one place the labels are built. The janitor finds a container by LABEL_INSTANCE alone.
export const containerLabels = ({
  instanceId,
  workerId,
  runId,
}: {
  instanceId: string;
  workerId: string;
  runId: number;
}): Record<string, string> => ({
  [LABEL_MANAGED]: '1',
  [LABEL_INSTANCE]: instanceId,
  [LABEL_RUN_ID]: String(runId),
  [LABEL_WORKER_ID]: workerId,
});
