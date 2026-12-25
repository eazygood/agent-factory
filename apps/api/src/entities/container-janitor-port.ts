// A null `runId` or `workerId` means the label was missing or not a plain value.
export type ManagedContainer = { name: string; runId: number | null; workerId: string | null };

// Only ever sees this instance's containers. `remove` takes names listManaged returned; an
// adapter skips any that is not a plain docker name and refuses the call for a name the worker
// never gives its containers.
export type ContainerJanitorPort = {
  listManaged: () => Promise<ManagedContainer[]>;
  remove: (input: { names: string[] }) => Promise<void>;
  // The same two, for the networks of a run's gate. A network goes after its containers.
  listManagedNetworks: () => Promise<ManagedContainer[]>;
  removeNetworks: (input: { names: string[] }) => Promise<void>;
};
