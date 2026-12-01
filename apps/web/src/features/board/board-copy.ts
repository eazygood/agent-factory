export const boardCopy = {
  title: 'Agent Factory',
  loading: 'Loading board…',
  empty: 'No tickets yet. Submit one with pnpm intake:sample.',
  emptyColumn: 'Nothing here',
  repositoryLabel: 'Repository',
  allRepositories: 'All repositories',
  unassigned: 'unassigned',
  updated: (age: string) => `Updated ${age}`,
  columnLabel: (title: string) => `${title} column`,
  columnHeading: ({ title, count }: { title: string; count: number }) => `${title} · ${count}`,
};
