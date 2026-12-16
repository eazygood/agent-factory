import { BoardSchema, RepoListSchema } from '@agent-factory/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiRequest } from './client.ts';
import { apiPaths } from './paths.ts';
import { BOARD_POLL_INTERVAL_MS } from './poll-intervals.ts';

// The prefix of every board query, whatever repository it is filtered to.
export const ALL_BOARDS_QUERY_KEY = ['board'] as const;

export const boardQueryKey = ({ repoId }: { repoId: number | null }) =>
  [...ALL_BOARDS_QUERY_KEY, repoId] as const;

export const useRepos = () =>
  useQuery({
    queryKey: ['repos'],
    queryFn: ({ signal }) => apiRequest({ path: apiPaths.repos, schema: RepoListSchema, signal }),
  });

export const useBoard = ({ repoId }: { repoId: number | null }) =>
  useQuery({
    queryKey: boardQueryKey({ repoId }),
    queryFn: ({ signal }) =>
      apiRequest({ path: apiPaths.tickets({ repoId }), schema: BoardSchema, signal }),
    refetchInterval: BOARD_POLL_INTERVAL_MS,
    placeholderData: keepPreviousData,
  });
