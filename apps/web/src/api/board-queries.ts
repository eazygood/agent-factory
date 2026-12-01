import { BoardSchema, RepoListSchema } from '@agent-factory/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiRequest } from './client.ts';
import { apiPaths } from './paths.ts';
import { BOARD_POLL_INTERVAL_MS } from './poll-intervals.ts';

export const useRepos = () =>
  useQuery({
    queryKey: ['repos'],
    queryFn: ({ signal }) => apiRequest({ path: apiPaths.repos, schema: RepoListSchema, signal }),
  });

export const useBoard = ({ repoId }: { repoId: number | null }) =>
  useQuery({
    queryKey: ['board', repoId],
    queryFn: ({ signal }) =>
      apiRequest({ path: apiPaths.tickets({ repoId }), schema: BoardSchema, signal }),
    refetchInterval: BOARD_POLL_INTERVAL_MS,
    placeholderData: keepPreviousData,
  });
