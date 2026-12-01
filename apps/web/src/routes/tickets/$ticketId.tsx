import { TicketIdSchema } from '@agent-factory/contracts';
import { createFileRoute } from '@tanstack/react-router';

// Placeholder so board cards can link to a typed route; the timeline page replaces it.
export const Route = createFileRoute('/tickets/$ticketId')({
  params: {
    parse: ({ ticketId }) => ({ ticketId: TicketIdSchema.parse(Number(ticketId)) }),
    stringify: ({ ticketId }) => ({ ticketId: String(ticketId) }),
  },
  component: () => null,
});
