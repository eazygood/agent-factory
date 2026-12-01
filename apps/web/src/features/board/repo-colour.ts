type RepoColour = { chip: string; text: string; edge: string };

const INDIGO: RepoColour = { chip: '#e0e7ff', text: '#3730a3', edge: '#6366f1' };

// Six colours that stay apart on a white card; the seventh repository reuses the first.
const PALETTE: RepoColour[] = [
  INDIGO,
  { chip: '#dcfce7', text: '#166534', edge: '#22c55e' },
  { chip: '#fce7f3', text: '#9d174d', edge: '#ec4899' },
  { chip: '#fef3c7', text: '#92400e', edge: '#f59e0b' },
  { chip: '#e0f2fe', text: '#075985', edge: '#0ea5e9' },
  { chip: '#ffedd5', text: '#9a3412', edge: '#f97316' },
];

export const repoColour = ({ repoId }: { repoId: number }) =>
  PALETTE[(repoId - 1) % PALETTE.length] ?? INDIGO;
