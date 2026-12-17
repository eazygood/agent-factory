export const DASHBOARD_ACTOR = 'dashboard';

// Fixed text: the timeline never carries anything a client, an agent or GitHub can influence.
export const DASHBOARD_RETRY_MESSAGE = 'Run queued again from the dashboard';

// The checks of a retry, in the order they are made.
export type RetryRefusal =
  'not_failed' | 'not_retryable' | 'repo_disconnected' | 'daily_limit' | 'run_active';

export type RetryResult =
  { queued: true; runId: number } | { queued: false; refusal: RetryRefusal };
