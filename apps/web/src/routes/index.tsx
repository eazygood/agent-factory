import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { BoardScreen } from '../features/board/BoardScreen.tsx';

// A bad ?repo= falls back to the unfiltered board instead of an error page.
const BoardSearchSchema = z.object({
  repo: z.coerce.number().int().positive().optional().catch(undefined),
});

const BoardPage = () => {
  const { repo } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <BoardScreen
      repoId={repo ?? null}
      onSelectRepo={(repoId) => void navigate({ search: { repo: repoId ?? undefined } })}
    />
  );
};

export const Route = createFileRoute('/')({
  validateSearch: BoardSearchSchema,
  component: BoardPage,
});
