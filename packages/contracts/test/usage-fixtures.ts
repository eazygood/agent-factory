export const USAGE = {
  inputTokens: 1_200,
  outputTokens: 300,
  cacheWrite5mTokens: 50,
  cacheWrite1hTokens: 10,
  cacheReadTokens: 4_000,
  modelCalls: 3,
  unknownCalls: 0,
  models: ['claude-sonnet-5-5'],
  cost: 0.0081,
  billing: 'api_key',
  state: 'exact',
};

export const TOTAL = {
  totalTokens: 5_560,
  inputTokens: 1_200,
  outputTokens: 300,
  cacheWriteTokens: 60,
  cacheReadTokens: 4_000,
  cost: 0.0081,
  currency: 'USD',
  atLeast: false,
  live: false,
  costUnknown: false,
};

export const RUN = {
  id: 3,
  status: 'succeeded',
  workerId: 'headless-a1f3',
  agent: 'claude-headless',
  simulated: false,
  pullRequestUrl: null,
  workspacePath: null,
  hasLog: false,
  traceUrl: null,
  sessionsStarted: 1,
  runCap: 2,
  currency: 'USD',
  usage: USAGE,
};

export const CARD = {
  id: 7,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'review',
  currentRun: RUN,
  latestEvent: null,
  usageTotal: TOTAL,
  retryable: false,
  stoppable: false,
  closable: false,
  hasMergeConflicts: false,
  hasFailedChecks: false,
  conflictsResolvable: false,
  checksFixable: false,
  updatedAt: '2026-11-30T07:31:06.000Z',
};

export const without = ({ from, field }: { from: Record<string, unknown>; field: string }) => {
  const rest = { ...from };

  delete rest[field];

  return rest;
};
