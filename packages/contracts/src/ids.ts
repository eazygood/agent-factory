import { z } from 'zod';

// The id and issue-number columns are Postgres integer: a larger value must answer 400, not a database 500.
export const INT4_MAX = 2_147_483_647;

export const RepoIdSchema = z.number().int().positive().max(INT4_MAX);

export const TicketIdSchema = z.number().int().positive().max(INT4_MAX);

export const RunIdSchema = z.number().int().positive().max(INT4_MAX);
