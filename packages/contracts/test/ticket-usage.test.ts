import { describe, expect, it } from 'vitest';

import {
  RunBillingSchema,
  RunSummarySchema,
  RunUsageSchema,
  TicketCardSchema,
  TicketTimelineSchema,
  UsageTotalSchema,
} from '../src/index.ts';

const USAGE = {
  inputTokens: 1_200,
  outputTokens: 300,
  cacheWrite5mTokens: 50,
  cacheWrite1hTokens: 10,
  cacheReadTokens: 4_000,
  modelCalls: 3,
  unknownCalls: 0,
  models: ['claude-sonnet-5-5'],
  costUsd: 0.0081,
  billing: 'api_key',
  state: 'exact',
};

const TOTAL = {
  totalTokens: 5_560,
  inputTokens: 1_200,
  outputTokens: 300,
  cacheWriteTokens: 60,
  cacheReadTokens: 4_000,
  costUsd: 0.0081,
  atLeast: false,
  live: false,
  costUnknown: false,
};

const RUN = {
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
  runCapUsd: 2,
  usage: USAGE,
};

const CARD = {
  id: 7,
  repo: { id: 1, owner: 'demo', name: 'async-utils' },
  issueNumber: 12,
  title: 'Preserve input order in mapLimit',
  stage: 'review',
  currentRun: RUN,
  latestEvent: null,
  usageTotal: TOTAL,
  retryable: false,
  hasMergeConflicts: false,
  updatedAt: '2026-11-30T07:31:06.000Z',
};

const without = ({ from, field }: { from: Record<string, unknown>; field: string }) => {
  const rest = { ...from };

  delete rest[field];

  return rest;
};

describe('RunUsageSchema', () => {
  it('accepts every state, a null cost and an empty model list', () => {
    for (const state of ['live', 'exact', 'at_least']) {
      expect(RunUsageSchema.parse({ ...USAGE, state }).state).toBe(state);
    }

    const unpriced = { ...USAGE, costUsd: null, models: [] };

    expect(RunUsageSchema.parse(unpriced)).toEqual(unpriced);
  });

  it('RunUsageSchema rejects negative tokens and an unknown state', () => {
    const counters = [
      'inputTokens',
      'outputTokens',
      'cacheWrite5mTokens',
      'cacheWrite1hTokens',
      'cacheReadTokens',
      'modelCalls',
      'unknownCalls',
    ];

    for (const field of counters) {
      expect(RunUsageSchema.safeParse({ ...USAGE, [field]: -1 }).success).toBe(false);
      expect(RunUsageSchema.safeParse({ ...USAGE, [field]: 1.5 }).success).toBe(false);
    }

    expect(RunUsageSchema.safeParse({ ...USAGE, costUsd: -0.01 }).success).toBe(false);
    expect(RunUsageSchema.safeParse({ ...USAGE, state: 'estimated' }).success).toBe(false);
    expect(RunUsageSchema.safeParse({ ...USAGE, state: 'AT_LEAST' }).success).toBe(false);
  });

  it('accepts the two billing modes and rejects a third', () => {
    expect(RunBillingSchema.options).toEqual(['api_key', 'subscription']);
    expect(RunUsageSchema.parse({ ...USAGE, billing: 'subscription' }).billing).toBe(
      'subscription',
    );
    expect(RunUsageSchema.safeParse({ ...USAGE, billing: 'mixed' }).success).toBe(false);
  });

  it('rejects usage that lacks a field', () => {
    for (const field of Object.keys(USAGE)) {
      expect(RunUsageSchema.safeParse(without({ from: USAGE, field })).success).toBe(false);
    }
  });
});

describe('RunSummarySchema usage', () => {
  it('carries the usage block, or null for a run whose agent never started', () => {
    expect(RunSummarySchema.parse(RUN).usage).toEqual(USAGE);
    expect(RunSummarySchema.parse({ ...RUN, usage: null }).usage).toBeNull();
  });

  it('rejects a run without the usage key', () => {
    expect(RunSummarySchema.safeParse(without({ from: RUN, field: 'usage' })).success).toBe(false);
  });
});

describe('UsageTotalSchema', () => {
  it('accepts a total, and a null cost when a run had none', () => {
    expect(UsageTotalSchema.parse(TOTAL)).toEqual(TOTAL);

    const unknown = { ...TOTAL, costUsd: null, costUnknown: true, atLeast: true };

    expect(UsageTotalSchema.parse(unknown)).toEqual(unknown);
  });

  it('rejects negative or fractional counts and a negative cost', () => {
    for (const field of [
      'totalTokens',
      'inputTokens',
      'outputTokens',
      'cacheWriteTokens',
      'cacheReadTokens',
    ]) {
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [field]: -1 }).success).toBe(false);
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [field]: 0.5 }).success).toBe(false);
    }

    expect(UsageTotalSchema.safeParse({ ...TOTAL, costUsd: -1 }).success).toBe(false);
  });

  it.each(['atLeast', 'live', 'costUnknown'])(
    'rejects a total whose %s is not a boolean',
    (key) => {
      expect(UsageTotalSchema.safeParse({ ...TOTAL, [key]: 'yes' }).success).toBe(false);
    },
  );
});

describe('TicketCardSchema usageTotal', () => {
  it('carries the total, or null for a ticket whose runs never started the agent', () => {
    expect(TicketCardSchema.parse(CARD).usageTotal).toEqual(TOTAL);
    expect(TicketCardSchema.parse({ ...CARD, usageTotal: null }).usageTotal).toBeNull();
  });

  it('rejects a card without the usageTotal key', () => {
    expect(TicketCardSchema.safeParse(without({ from: CARD, field: 'usageTotal' })).success).toBe(
      false,
    );
  });
});

describe('TicketTimelineSchema runs', () => {
  const ticket = without({ from: CARD, field: 'latestEvent' });
  const older = { ...RUN, id: 2, status: 'failed', usage: null };

  it('lists the runs in the order given', () => {
    const timeline = TicketTimelineSchema.parse({ ticket, events: [], runs: [RUN, older] });

    expect(timeline.runs.map((run) => run.id)).toEqual([3, 2]);
    expect(timeline.ticket.usageTotal).toEqual(TOTAL);
  });

  it('accepts no runs and rejects a timeline without the runs key', () => {
    expect(TicketTimelineSchema.parse({ ticket, events: [], runs: [] }).runs).toEqual([]);
    expect(TicketTimelineSchema.safeParse({ ticket, events: [] }).success).toBe(false);
  });

  it('rejects a run whose usage is malformed', () => {
    const bad = { ...older, usage: { ...USAGE, state: 'estimated' } };

    expect(TicketTimelineSchema.safeParse({ ticket, events: [], runs: [bad] }).success).toBe(false);
  });
});
