export const ANTHROPIC_UPSTREAM = 'https://api.anthropic.com';
// No /v1 suffix: the request path carries it, and the upstream's own path is prepended.
export const OPENROUTER_UPSTREAM = 'https://openrouter.ai/api';

// The upstream follows the credential, so a key is never sent to the other provider's host.
export const UPSTREAM_BY_KIND = {
  api_key: ANTHROPIC_UPSTREAM,
  openrouter: OPENROUTER_UPSTREAM,
} as const;

type AllowedRoute = { metered: boolean };

// Keyed "METHOD /path", matched exactly: a path that only reaches one after normalizing is refused.
export const ALLOWED_PATHS: ReadonlyMap<string, AllowedRoute> = new Map([
  ['POST /v1/messages', { metered: true }],
  ['POST /v1/messages/count_tokens', { metered: false }],
]);

export const MAX_REQUEST_BYTES = 10_485_760;
// No progress for this long: the wait for reply headers, then the gap between upstream chunks.
export const UPSTREAM_TIMEOUT_MS = 600_000;
export const STAND_IN_BYTES = 32;
// One call may not ask for more output than this, so a single call cannot spend a session's
// allowance on its own.
export const MAX_OUTPUT_TOKENS_PER_CALL = 32_000;
// The smallest thinking budget the API accepts, and the room left under max_tokens for the answer.
export const MIN_THINKING_BUDGET_TOKENS = 1_024;
export const THINKING_HEADROOM_TOKENS = 1_024;
// A call whose ask the remaining allowance cannot pay this much output for is not sent: a reply
// shorter than a thinking budget plus its headroom is cut off before it says anything useful.
export const MIN_AFFORDABLE_OUTPUT_TOKENS = MIN_THINKING_BUDGET_TOKENS + THINKING_HEADROOM_TOKENS;
export const REFUSED_BIND_HOSTS = ['0.0.0.0', '::', ''];

export const HTTP_SUCCESS_MIN = 200;
export const HTTP_SUCCESS_BELOW = 300;
export const HTTP_BAD_REQUEST = 400;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;
export const HTTP_PAYLOAD_TOO_LARGE = 413;
export const HTTP_BAD_GATEWAY = 502;
export const HTTP_GATEWAY_TIMEOUT = 504;
