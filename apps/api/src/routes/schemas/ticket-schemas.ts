import { z } from 'zod';

export const TicketListQuerySchema = z.object({
  repoId: z.coerce.number().int().positive().optional(),
});

export type TicketListQuery = z.infer<typeof TicketListQuerySchema>;

export const TicketParamsSchema = z.object({
  ticketId: z.coerce.number().int().positive(),
});

export type TicketParams = z.infer<typeof TicketParamsSchema>;
