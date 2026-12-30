import { DASHBOARD_ACTOR, TELEGRAM_ACTOR } from './ticket-retry.ts';
import type { RetrySource } from './ticket-retry.ts';

// Fixed text: the timeline never carries anything a client, an agent or GitHub can influence.
export const CHECK_FIX_EVENT_BY_SOURCE: Record<RetrySource, { actor: string; message: string }> = {
  dashboard: { actor: DASHBOARD_ACTOR, message: 'Check fix requested from the dashboard' },
  telegram: { actor: TELEGRAM_ACTOR, message: 'Check fix requested from Telegram' },
};

export type CheckFixRefusal =
  'no_failed_checks' | 'run_active' | 'daily_limit' | 'repo_disconnected';

export type CheckFixResult =
  { queued: true; runId: number } | { queued: false; refusal: CheckFixRefusal };

// A failed check as GitHub names it and the end of its job log: both are untrusted text.
export type FailedCheckLog = { name: string; logTail: string };

export const MAX_FAILED_CHECKS = 5;
export const FAILED_CHECK_LOG_TAIL_CHARACTERS = 6_000;
export const CHECK_FINDINGS_MAX_LENGTH = 4_000;
export const FINDINGS_TRUNCATED_NOTE = '\n[explanation truncated]';
// Said when the agent ends without a final message, so the pull request still gets an answer.
export const NO_EXPLANATION_TEXT = 'The agent gave no explanation.';
export const FINDINGS_COMMENT_LEAD = 'The agent looked at the failed checks:';
// Fixed text: the explanation itself is the agent's and never goes on the timeline. The
// notification reads it back to tell a run that pushed from one that did not.
export const NOTHING_CHANGED_MESSAGE = 'The agent looked at the failed checks and changed nothing';
