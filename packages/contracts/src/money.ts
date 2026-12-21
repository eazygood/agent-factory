import { z } from 'zod';

// The list matches the CHECK constraints on repos.currency and runs.currency. A second currency
// takes a migration that widens both, and a price table written in it.
export const CurrencySchema = z.enum(['USD']);

export type Currency = z.infer<typeof CurrencySchema>;
