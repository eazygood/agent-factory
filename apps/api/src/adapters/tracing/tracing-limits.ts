// Bounds that keep tracing off a run's path: a full queue drops spans, an export or a shutdown
// flush gives up rather than hold the worker.
export const TRACE_QUEUE_MAX_SPANS = 2048;
export const TRACE_EXPORT_BATCH_MAX_SPANS = 256;
export const TRACE_EXPORT_DELAY_MS = 2_000;
export const TRACE_EXPORT_TIMEOUT_MS = 5_000;
export const TRACE_SHUTDOWN_TIMEOUT_MS = 5_000;
