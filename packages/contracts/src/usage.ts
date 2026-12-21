import { z } from 'zod';

import { CurrencySchema } from './money.ts';

// The order matches the CHECK constraint on runs.billing. `subscription` stays in the list
// although nothing writes it, so the mode can return without a migration.
export const RunBillingSchema = z.enum(['api_key', 'subscription']);

export type RunBilling = z.infer<typeof RunBillingSchema>;

// live: the agent is still running; exact: every call was counted; at_least: a call went
// uncounted, or the run ended without its final usage write, so the numbers are a floor.
export const UsageStateSchema = z.enum(['live', 'exact', 'at_least']);

export type UsageState = z.infer<typeof UsageStateSchema>;

const CountSchema = z.number().int().nonnegative();

export const RunUsageSchema = z.object({
  inputTokens: CountSchema,
  outputTokens: CountSchema,
  cacheWrite5mTokens: CountSchema,
  cacheWrite1hTokens: CountSchema,
  cacheReadTokens: CountSchema,
  modelCalls: CountSchema,
  unknownCalls: CountSchema,
  models: z.array(z.string()),
  // In the run's currency. Null once any call had a model with no price: a sum with a hole in it is
  // not a lower bound.
  cost: z.number().nonnegative().nullable(),
  billing: RunBillingSchema,
  state: UsageStateSchema,
});

export type RunUsage = z.infer<typeof RunUsageSchema>;

// Every run of a ticket added up; cache writes are the 5-minute and 1-hour kinds together.
export const UsageTotalSchema = z.object({
  totalTokens: CountSchema,
  inputTokens: CountSchema,
  outputTokens: CountSchema,
  cacheWriteTokens: CountSchema,
  cacheReadTokens: CountSchema,
  cost: z.number().nonnegative().nullable(),
  currency: CurrencySchema,
  atLeast: z.boolean(),
  live: z.boolean(),
  costUnknown: z.boolean(),
});

export type UsageTotal = z.infer<typeof UsageTotalSchema>;
