import {
  CloseTicketResponseSchema,
  FixChecksResponseSchema,
  type CloseReason,
  ResolveConflictsResponseSchema,
  RetryTicketResponseSchema,
  StopTicketResponseSchema,
} from '@agent-factory/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { ALL_BOARDS_QUERY_KEY } from './board-queries.ts';
import { postJson } from './client.ts';
import { apiPaths } from './paths.ts';
import { ticketTimelineQueryKey } from './ticket-queries.ts';

export const useRetryTicket = () => {
  const queryClient = useQueryClient();

  return useMutation({
    // Like the read queries: Query's default pauses offline and would leave the button pending.
    networkMode: 'always',
    mutationFn: ({ ticketId }: { ticketId: number }) =>
      postJson({
        path: apiPaths.retryTicket({ ticketId }),
        body: {},
        schema: RetryTicketResponseSchema,
      }),
    // Returned, so the button stays disabled until the new state is on screen.
    onSuccess: (_queued, { ticketId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALL_BOARDS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ticketTimelineQueryKey({ ticketId }) }),
      ]),
  });
};

export const useStopTicket = () => {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: 'always',
    mutationFn: ({ ticketId }: { ticketId: number }) =>
      postJson({
        path: apiPaths.stopTicket({ ticketId }),
        body: {},
        schema: StopTicketResponseSchema,
      }),
    onSuccess: (_stopped, { ticketId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALL_BOARDS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ticketTimelineQueryKey({ ticketId }) }),
      ]),
  });
};

export const useResolveConflicts = () => {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: 'always',
    mutationFn: ({ ticketId }: { ticketId: number }) =>
      postJson({
        path: apiPaths.resolveConflicts({ ticketId }),
        body: {},
        schema: ResolveConflictsResponseSchema,
      }),
    onSuccess: (_queued, { ticketId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALL_BOARDS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ticketTimelineQueryKey({ ticketId }) }),
      ]),
  });
};

export const useFixChecks = () => {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: 'always',
    mutationFn: ({ ticketId }: { ticketId: number }) =>
      postJson({
        path: apiPaths.fixChecks({ ticketId }),
        body: {},
        schema: FixChecksResponseSchema,
      }),
    onSuccess: (_queued, { ticketId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALL_BOARDS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ticketTimelineQueryKey({ ticketId }) }),
      ]),
  });
};
export const useCloseTicket = () => {
  const queryClient = useQueryClient();

  return useMutation({
    networkMode: 'always',
    mutationFn: ({ ticketId, reason }: { ticketId: number; reason: CloseReason }) =>
      postJson({
        path: apiPaths.closeTicket({ ticketId }),
        body: { reason },
        schema: CloseTicketResponseSchema,
      }),
    onSuccess: (_closed, { ticketId }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ALL_BOARDS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ticketTimelineQueryKey({ ticketId }) }),
      ]),
  });
};
