export const boardCopy = {
  title: 'Agent Factory',
  loading: 'Loading board…',
  empty: 'No tickets yet. Submit one with pnpm intake:sample.',
  emptyColumn: 'Nothing here',
  repositoryLabel: 'Repository',
  allRepositories: 'All repositories',
  unassigned: 'unassigned',
  views: { board: 'Board', table: 'Table', label: 'View' },
  tableLabel: 'Tickets',
  tableColumns: ['Repo', 'Issue', 'Stage', 'Agent', 'Doing now', 'Updated'],
  noActivity: '—',
  columnHeading: ({ title, count }: { title: string; count: number }) => `${title} · ${count}`,
  agentOwner: ({ agent, workerId }: { agent: string; workerId: string }) =>
    `${agent} · ${workerId}`,
};
