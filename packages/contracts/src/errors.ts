import { z } from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'invalid_request',
  'unauthorized',
  'not_found',
  'internal',
]);

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({ code: ApiErrorCodeSchema, message: z.string() }),
});

export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
