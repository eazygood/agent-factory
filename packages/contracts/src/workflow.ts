import { z } from 'zod';

// The order of each list matches the CHECK constraints, as the latest migration left them.
export const RepoStatusSchema = z.enum(['connected', 'disconnected']);

export type RepoStatus = z.infer<typeof RepoStatusSchema>;

export const TicketStageSchema = z.enum([
  'queued',
  'in_progress',
  'review',
  'done',
  'failed',
  'closed',
]);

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
  'pull_request_opened',
  'pull_request_merged',
  'pull_request_closed',
  'agent_session_started',
  'agent_session_ended',
  'run_requeued',
  'pull_request_updated',
  'pull_request_reopened',
  'pull_request_conflicted',
  'pull_request_conflicts_cleared',
  'pull_request_checks_failed',
  'pull_request_checks_passed',
  'host_refused',
  'host_decided',
  'ticket_closed',
  'ticket_reopened',
]);

export type EventType = z.infer<typeof EventTypeSchema>;

// Set by the server on events an external agent reported, so the dashboard can label them.
export const AGENT_REPORTED_SOURCE = 'agent_reported';

// The dashboard shows a run's sessions as "n of 3", so the repair loop and the screen share one cap.
export const MAX_AGENT_SESSIONS = 3;
