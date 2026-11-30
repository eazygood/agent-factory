export type AppLimits = {
  requestTimeoutMs: number;
  bodyLimitBytes: number;
};

export const DEFAULT_APP_LIMITS: AppLimits = {
  // Bounds a client that trickles its headers.
  requestTimeoutMs: 15_000,
  // The intake body holds at most 65,536 characters of issue body, which is 262,144 bytes in
  // 4-byte UTF-8, plus the title, labels and repository; 320 KiB fits that and rejects a flood
  // before it is buffered or parsed.
  bodyLimitBytes: 327_680,
};
