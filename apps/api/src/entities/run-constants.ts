import { MAX_AGENT_SESSIONS } from '@agent-factory/contracts';

export { MAX_AGENT_SESSIONS };

// Fixed text, never agent or tool output: it goes onto the timeline, where secrets must not.
export const WORKER_STOPPED_MESSAGE = 'The worker stopped before the run finished';
export const RUN_REQUEUED_MESSAGE = 'The worker stopped; the run was queued again';

// `claim_count` of a run no worker has taken before.
export const FIRST_CLAIM_NUMBER = 1;

export const RUN_HEARTBEAT_INTERVAL_MS = 30_000;
export const RUN_LEASE_MS = 120_000;
export const RUN_LEASE_SWEEP_INTERVAL_MS = 60_000;
// Shorter than the heartbeat interval, so a hung connection cannot hold one renewal into the next.
export const RUN_RENEW_QUERY_TIMEOUT_MS = 10_000;
// pnpm forwards one Ctrl-C as two SIGINTs a few milliseconds apart; they must count as one.
export const SIGINT_DEBOUNCE_MS = 1_000;
// The shell's convention for a process ended by SIGINT: 128 + 2.
export const SIGINT_EXIT_CODE = 130;

export const REDACTED_PLACEHOLDER = '[REDACTED]';
// Owner-only: the log can still hold fragments of agent output that no secret list recognised.
export const RUN_LOG_FILE_MODE = 0o600;

export const AGENT_IMAGE = 'agent-factory-agent:3';
// A runaway or forking process stops at these, not at the host's own limits.
export const CONTAINER_PIDS_LIMIT = 512;
export const CONTAINER_MEMORY = '4g';
export const CONTAINER_CPUS = 2;
export const AGENT_MAX_TURNS = 60;
export const AGENT_TIMEOUT_MS = 1_800_000;
export const MILLISECONDS_PER_SECOND = 1_000;

// The worker ticks a counter into the run's control directory, which the agent's container sees
// read-only; its watchdog stops the agent once the counter stands still. Twelve ticks fit in the
// stale limit, so a slow disk does not kill a live agent.
export const AGENT_CONTROL_MOUNT = '/run/factory';
export const ALIVE_FILE_NAME = 'alive';
export const ALIVE_INTERVAL_MS = 5_000;
export const WATCHDOG_STALE_SECONDS = 60;
// Past AGENT_TIMEOUT_MS, so the worker's own timeout ends a run it can still see first.
export const WATCHDOG_HARD_LIMIT_MARGIN_MS = 120_000;
export const STEP_MESSAGE_MAX_LENGTH = 500;
export const GITHUB_REQUEST_TIMEOUT_MS = 30_000;
export const CHECK_TIMEOUT_MS = 600_000;
// What a repair session is shown of a failed check's output: the end, where the failure is.
export const CHECK_OUTPUT_TAIL_CHARACTERS = 10_000;
// One wait between each pair of attempts, so a publish tries three times and sleeps twice.
export const PUBLISH_ATTEMPTS = 3;
export const PUBLISH_BACKOFF_MS = [5_000, 20_000] as const;
// A session's settle that throws is tried again: its reservation is never charged once the run has
// ended, so a lost one would cut the repo's monthly allowance until the month rolls over.
export const SETTLE_ATTEMPTS = 3;
export const SETTLE_RETRY_DELAY_MS = 500;
export const COMMIT_SUBJECT_MAX_LENGTH = 72;
// What a container's stderr line gets in the run log, so it reads apart from stdout.
export const STDERR_LOG_PREFIX = '[stderr] ';

export const WORKSPACE_RETENTION_DAYS = 7;
export const MILLISECONDS_PER_DAY = 86_400_000;

// The caller's own timeout wins; these apply when it passes none. Only the two network calls
// (clone, push) get the long one.
export const GIT_NETWORK_TIMEOUT_MS = 300_000;
export const GIT_LOCAL_TIMEOUT_MS = 60_000;

export const EXPORT_PATCH_TIMEOUT_MS = 120_000;
export const EXPORT_PATCH_MAX_BYTES = 33_554_432;

// The most one source of comment text may add to the prompt.
export const CONVERSATION_SOURCE_MAX_LENGTH = 20_000;
