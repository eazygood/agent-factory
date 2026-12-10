import { RepoIdSchema } from '@agent-factory/contracts';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { BoardScreen } from '../features/board/BoardScreen.tsx';
import { BOARD_VIEWS, DEFAULT_BOARD_VIEW } from '../features/board/ViewSwitch.tsx';

// A bad ?repo= or ?view= falls back to the unfiltered board instead of an error page.
const BoardSearchSchema = z.object({
  repo: z.coerce.number().pipe(RepoIdSchema).optional().catch(undefined),
  view: z.enum(BOARD_VIEWS).optional().catch(undefined),
});

const BoardPage = () => {
  const { repo, view } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <BoardScreen
      repoId={repo ?? null}
      view={view ?? DEFAULT_BOARD_VIEW}
      onSelectRepo={(repoId) =>
        void navigate({ search: (prev) => ({ ...prev, repo: repoId ?? undefined }) })
      }
    />
  );
};

export const Route = createFileRoute('/')({
  validateSearch: BoardSearchSchema,
  component: BoardPage,
});
