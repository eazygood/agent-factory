export type AppLimits = {
  requestTimeoutMs: number;
  bodyLimitBytes: number;
};

export const DEFAULT_APP_LIMITS: AppLimits = {
  // Bounds a client that trickles its headers.
  requestTimeoutMs: 15_000,
  // zod counts UTF-16 units and a JSON-escaped control character takes 6 bytes, so this leaves
  // headroom over 65,536 characters; a maximal-escape body gets 413, which is still a refusal.
  bodyLimitBytes: 327_680,
};
