import { z } from 'zod';

export const RepoIdSchema = z.number().int().positive();

export const TicketIdSchema = z.number().int().positive();
