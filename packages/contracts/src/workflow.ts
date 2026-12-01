import { z } from 'zod';

// The order of each list matches the CHECK constraint in the core-tables migration.
export const RepoStatusSchema = z.enum(['connected']);

export type RepoStatus = z.infer<typeof RepoStatusSchema>;

export const TicketStageSchema = z.enum(['queued', 'in_progress', 'done', 'failed']);

export type TicketStage = z.infer<typeof TicketStageSchema>;

export const RunStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed']);

export type RunStatus = z.infer<typeof RunStatusSchema>;

export const EventTypeSchema = z.enum([
  'ticket_created',
  'run_queued',
  'duplicate_ignored',
  'run_claimed',
  'file_inspected',
  'edit_prepared',
  'check_ran',
  'run_finished',
]);

export type EventType = z.infer<typeof EventTypeSchema>;

// Set by the server on events an external agent reported, so the dashboard can label them.
export const AGENT_REPORTED_SOURCE = 'agent_reported';
