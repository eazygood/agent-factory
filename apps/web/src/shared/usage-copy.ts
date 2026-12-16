import type { RunBilling, UsageState } from '@agent-factory/contracts';

export const usageCopy = {
  tokens: 'tokens',
  atLeast: '≥',
  costUnknown: 'cost unknown',
  running: 'running',
  noUsage: 'No usage yet',
  none: '—',
  separator: ' · ',
  modelSeparator: ', ',
  billing: {
    api_key: 'API key',
    subscription: 'Subscription',
  } satisfies Record<RunBilling, string>,
  state: {
    live: 'running',
    at_least: 'at least',
    exact: 'exact',
  } satisfies Record<UsageState, string>,
  attempts: {
    title: 'Attempts',
    empty: 'No attempts yet.',
    columns: [
      'Run',
      'Input',
      'Output',
      'Cache write',
      'Cache read',
      'Calls',
      'Models',
      'Cost',
      'Billing',
      'State',
    ],
    run: ({ id }: { id: number }) => `Run #${id}`,
    callsWithUnknown: ({
      modelCalls,
      unknownCalls,
    }: {
      modelCalls: number;
      unknownCalls: number;
    }) => `${modelCalls} (${unknownCalls} unknown)`,
  },
};
