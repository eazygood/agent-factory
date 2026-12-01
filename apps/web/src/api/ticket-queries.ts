import { TicketTimelineSchema } from '@agent-factory/contracts';
import { useQuery } from '@tanstack/react-query';

import { timelinePollInterval } from '../features/timeline/timeline-poll.ts';
import { apiRequest } from './client.ts';
import { apiPaths } from './paths.ts';

export const useTicketTimeline = ({ ticketId }: { ticketId: number }) =>
  useQuery({
    queryKey: ['ticket', ticketId],
    queryFn: ({ signal }) =>
      apiRequest({ path: apiPaths.ticket({ ticketId }), schema: TicketTimelineSchema, signal }),
    refetchInterval: (query) => timelinePollInterval({ stage: query.state.data?.ticket.stage }),
  });
