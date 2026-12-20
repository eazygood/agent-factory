import type { RunUsage, UsageTotal } from '@agent-factory/contracts';

// 48_213 tokens and 1.3449 dollars: the pair the dashboard copy is specified against.
export const buildUsageTotal = (overrides: Partial<UsageTotal> = {}): UsageTotal => ({
  totalTokens: 48_213,
  inputTokens: 12_000,
  outputTokens: 2_000,
  cacheWriteTokens: 4_213,
  cacheReadTokens: 30_000,
  cost: 1.3449,
  currency: 'USD',
  atLeast: false,
  live: false,
  costUnknown: false,
  ...overrides,
});

export const buildRunUsage = (overrides: Partial<RunUsage> = {}): RunUsage => ({
  inputTokens: 12_345,
  outputTokens: 2_100,
  cacheWrite5mTokens: 40_000,
  cacheWrite1hTokens: 10_000,
  cacheReadTokens: 1_200_000,
  modelCalls: 14,
  unknownCalls: 0,
  models: ['claude-sonnet-5-5'],
  cost: 1.3449,
  billing: 'api_key',
  state: 'exact',
  ...overrides,
});
