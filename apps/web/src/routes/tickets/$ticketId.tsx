import { TicketIdSchema } from '@agent-factory/contracts';
import { createFileRoute, notFound } from '@tanstack/react-router';
import { z } from 'zod';

import { TimelineScreen } from '../../features/timeline/TimelineScreen.tsx';

const TicketParamsSchema = z.object({ ticketId: z.coerce.number().pipe(TicketIdSchema) });

const TimelinePage = () => {
  const { ticketId } = Route.useParams();

  return <TimelineScreen ticketId={ticketId} />;
};

export const Route = createFileRoute('/tickets/$ticketId')({
  params: {
    parse: (params) => {
      const parsed = TicketParamsSchema.safeParse(params);

      if (!parsed.success) {
        // The router's notFound() returns a plain object that it recognises by shape, not an Error.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw notFound();
      }

      return parsed.data;
    },
    stringify: ({ ticketId }) => ({ ticketId: String(ticketId) }),
  },
  component: TimelinePage,
});
