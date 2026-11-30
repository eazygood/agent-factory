export type AppLimits = {
  requestTimeoutMs: number;
  bodyLimitBytes: number;
};

export const DEFAULT_APP_LIMITS: AppLimits = {
  // Bounds a client that trickles its headers.
  requestTimeoutMs: 15_000,
  // No route reads a body yet; a small cap rejects a flood before it is buffered or parsed.
  bodyLimitBytes: 1024,
};
