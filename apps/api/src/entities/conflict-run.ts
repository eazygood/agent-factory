import { DASHBOARD_ACTOR, TELEGRAM_ACTOR } from './ticket-retry.ts';
import type { RetrySource } from './ticket-retry.ts';

// Fixed text: the timeline never carries anything a client, an agent or GitHub can influence.
export const CONFLICT_RUN_EVENT_BY_SOURCE: Record<RetrySource, { actor: string; message: string }> =
  {
    dashboard: {
      actor: DASHBOARD_ACTOR,
      message: 'Conflict resolution requested from the dashboard',
    },
    telegram: { actor: TELEGRAM_ACTOR, message: 'Conflict resolution requested from Telegram' },
  };

export type ConflictRunRefusal = 'no_conflict' | 'run_active' | 'daily_limit' | 'repo_disconnected';

export type ConflictRunResult =
  { queued: true; runId: number } | { queued: false; refusal: ConflictRunRefusal };
