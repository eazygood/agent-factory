import type { ContainerJanitorPort, ManagedContainer } from '../../src/entities/run-ports.ts';

// Stands in for docker: a removal takes the container out of what is listed next, so a second
// cleanup sees what a real one would. Nothing here touches a real container.
export const fakeJanitor = ({ containers = [] }: { containers?: ManagedContainer[] } = {}) => {
  let live = [...containers];
  const removals: string[][] = [];
  const state = { lists: 0 };

  const port: ContainerJanitorPort = {
    listManaged: () => {
      state.lists += 1;

      return Promise.resolve([...live]);
    },
    remove: ({ names }) => {
      removals.push(names);
      live = live.filter(({ name }) => !names.includes(name));

      return Promise.resolve();
    },
  };

  return {
    port,
    appear: ({ name, runId, workerId }: ManagedContainer) => {
      live.push({ name, runId, workerId });
    },
    removals: () => removals,
    removedNames: () => removals.flat().sort(),
    lists: () => state.lists,
  };
};

export const containerOf = ({
  name,
  runId,
  workerId = null,
}: {
  name: string;
  runId: number | null;
  workerId?: string | null;
}): ManagedContainer => ({ name, runId, workerId });
