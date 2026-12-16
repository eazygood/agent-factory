import { TicketTimelineSchema } from '@agent-factory/contracts';
import { useQuery } from '@tanstack/react-query';

import { timelinePollInterval } from '../features/timeline/timeline-poll.ts';
import { isApiError } from './api-error.ts';
import { apiRequest } from './client.ts';
import { apiPaths } from './paths.ts';

export const ticketTimelineQueryKey = ({ ticketId }: { ticketId: number }) =>
  ['ticket', ticketId] as const;

export const useTicketTimeline = ({ ticketId }: { ticketId: number }) =>
  useQuery({
    queryKey: ticketTimelineQueryKey({ ticketId }),
    queryFn: ({ signal }) =>
      apiRequest({ path: apiPaths.ticket({ ticketId }), schema: TicketTimelineSchema, signal }),
    // A missing ticket will not appear by waiting. `unreachable` keeps polling so the page recovers
    // by itself when the API comes back.
    refetchInterval: (query) =>
      isApiError({ error: query.state.error, code: 'not_found' })
        ? false
        : timelinePollInterval({ stage: query.state.data?.ticket.stage }),
  });
