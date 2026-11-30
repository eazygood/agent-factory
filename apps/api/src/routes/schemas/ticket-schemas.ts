import { z } from 'zod';

// The id and issue-number columns are Postgres integer: a larger value must answer 400, not a database 500.
export const INT4_MAX = 2_147_483_647;

export const TicketListQuerySchema = z.object({
  repoId: z.coerce.number().int().positive().max(INT4_MAX).optional(),
});

export type TicketListQuery = z.infer<typeof TicketListQuerySchema>;

export const TicketParamsSchema = z.object({
  ticketId: z.coerce.number().int().positive().max(INT4_MAX),
});

export type TicketParams = z.infer<typeof TicketParamsSchema>;
