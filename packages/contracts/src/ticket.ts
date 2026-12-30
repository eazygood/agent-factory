import { z } from 'zod';

import { RepoIdSchema, TicketIdSchema } from './ids.ts';
import { CurrencySchema } from './money.ts';
import { RunUsageSchema, UsageTotalSchema } from './usage.ts';
import { EventTypeSchema, RunStatusSchema, TicketStageSchema } from './workflow.ts';

// The value becomes an href, and zod's plain z.url() accepts `javascript:`; GitHub's html_url
// is always https.
const PullRequestUrlSchema = z.url({ protocol: /^https$/ });

// An href as well, so `javascript:` is refused. It may be http: a local Langfuse is served on
// http://localhost:3100.
const TraceUrlSchema = z.url({ protocol: /^https?$/ });

export const RunSummarySchema = z.object({
  id: z.number().int().positive(),
  status: RunStatusSchema,
  workerId: z.string().nullable(),
  agent: z.string().nullable(),
  simulated: z.boolean(),
  pullRequestUrl: PullRequestUrlSchema.nullable(),
  workspacePath: z.string().nullable(),
  // The log's path stays on the server; the dashboard only learns that the log route has one.
  hasLog: z.boolean(),
  // Null without Langfuse configured on the API, or for a run no traced worker ever claimed.
  traceUrl: TraceUrlSchema.nullable(),
  // Out of MAX_AGENT_SESSIONS: the repair loop's budget, which a retry starts over.
  sessionsStarted: z.number().int().nonnegative(),
  // The run's spending cap, fixed when its first session reserved. Null for a run that never
  // reserved one: a queued run, or a simulated one.
  runCap: z.number().positive().nullable(),
  // The currency of the cap and of the run's usage cost.
  currency: CurrencySchema,
  // Null for a run whose agent never started: it has no usage to show.
  usage: RunUsageSchema.nullable(),
});

export type RunSummary = z.infer<typeof RunSummarySchema>;

export const EventSummarySchema = z.object({
  type: EventTypeSchema,
  message: z.string(),
  simulated: z.boolean(),
  createdAt: z.iso.datetime(),
});

export const TicketCardSchema = z.object({
  id: TicketIdSchema,
  repo: z.object({ id: RepoIdSchema, owner: z.string(), name: z.string() }),
  issueNumber: z.number().int().positive(),
  title: z.string(),
  stage: TicketStageSchema,
  currentRun: RunSummarySchema.nullable(),
  latestEvent: EventSummarySchema.nullable(),
  // Null when none of the ticket's runs ever started the agent.
  usageTotal: UsageTotalSchema.nullable(),
  // Decided by the server, so the dashboard never re-derives the rule behind "Try again".
  retryable: z.boolean(),
  // Decided by the server too: the latest run is a headless one, queued or running.
  stoppable: z.boolean(),
  // Decided by the server too: the ticket is failed, so "Close" applies.
  closable: z.boolean(),
  // True while the ticket waits in review on a pull request that conflicts with the default
  // branch; the worker sets it and any move to another stage clears it.
  hasMergeConflicts: z.boolean(),
  // True while the ticket waits in review on a pull request whose GitHub checks failed.
  hasFailedChecks: z.boolean(),
  // Decided by the server, like retryable: the rule behind "Resolve conflicts".
  conflictsResolvable: z.boolean(),
  // Decided by the server too: the rule behind "Check and fix tests".
  checksFixable: z.boolean(),
  updatedAt: z.iso.datetime(),
});

export type TicketCard = z.infer<typeof TicketCardSchema>;

export const BoardSchema = z.object({ tickets: z.array(TicketCardSchema) });

export type Board = z.infer<typeof BoardSchema>;

export const TimelineEventSchema = z.object({
  id: z.number().int().positive(),
  type: EventTypeSchema,
  actor: z.string(),
  message: z.string(),
  simulated: z.boolean(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
});

export type TimelineEvent = z.infer<typeof TimelineEventSchema>;

export const TicketTimelineSchema = z.object({
  ticket: TicketCardSchema.omit({ latestEvent: true }),
  events: z.array(TimelineEventSchema),
  // Every run, newest first; the ticket's currentRun is the first.
  runs: z.array(RunSummarySchema),
});

export type TicketTimeline = z.infer<typeof TicketTimelineSchema>;

export const RetryTicketResponseSchema = z.object({ runId: z.number().int().positive() });

export type RetryTicketResponse = z.infer<typeof RetryTicketResponseSchema>;

export const StopTicketResponseSchema = z.object({ runId: z.number().int().positive() });

export type StopTicketResponse = z.infer<typeof StopTicketResponseSchema>;

export const ResolveConflictsResponseSchema = z.object({ runId: z.number().int().positive() });

export type ResolveConflictsResponse = z.infer<typeof ResolveConflictsResponseSchema>;

export const FixChecksResponseSchema = z.object({ runId: z.number().int().positive() });

export type FixChecksResponse = z.infer<typeof FixChecksResponseSchema>;

// A fixed list, not free text: the timeline only carries fixed messages.
export const CLOSE_REASONS = [
  'solved_elsewhere',
  'not_needed',
  'duplicate',
  'not_suitable',
] as const;

export const CloseReasonSchema = z.enum(CLOSE_REASONS);

export type CloseReason = z.infer<typeof CloseReasonSchema>;

export const CloseTicketRequestSchema = z.object({ reason: CloseReasonSchema });

export type CloseTicketRequest = z.infer<typeof CloseTicketRequestSchema>;

export const CloseTicketResponseSchema = z.object({ ticketId: TicketIdSchema });

export type CloseTicketResponse = z.infer<typeof CloseTicketResponseSchema>;
