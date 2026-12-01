import { INT4_MAX } from '@agent-factory/contracts';
import { z } from 'zod';

export const TicketListQuerySchema = z.object({
  repoId: z.coerce.number().int().positive().max(INT4_MAX).optional(),
});

export type TicketListQuery = z.infer<typeof TicketListQuerySchema>;

export const TicketParamsSchema = z.object({
  ticketId: z.coerce.number().int().positive().max(INT4_MAX),
});

export type TicketParams = z.infer<typeof TicketParamsSchema>;
