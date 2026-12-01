import { z } from 'zod';

import { RepoIdSchema, TicketIdSchema } from './ids.ts';
import { EventTypeSchema, RunStatusSchema, TicketStageSchema } from './workflow.ts';

export const RunSummarySchema = z.object({
  id: z.number().int().positive(),
  status: RunStatusSchema,
  workerId: z.string().nullable(),
  agent: z.string().nullable(),
  simulated: z.boolean(),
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
});

export type TicketTimeline = z.infer<typeof TicketTimelineSchema>;
