import { ExportResultCode } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { BatchSpanProcessor, type SpanExporter } from '@opentelemetry/sdk-trace';

import type { RunTracingPort } from '../../entities/run-tracing.ts';
import type { Logger } from '../../types.ts';
import { createOtelRunTracing } from './otel-run-tracing.ts';
import {
  TRACE_EXPORT_BATCH_MAX_SPANS,
  TRACE_EXPORT_DELAY_MS,
  TRACE_EXPORT_TIMEOUT_MS,
  TRACE_QUEUE_MAX_SPANS,
} from './tracing-limits.ts';
import { withoutTrailingSlash } from './without-trailing-slash.ts';

export type LangfuseSettings = { baseUrl: string; publicKey: string; secretKey: string };

const OTLP_TRACES_PATH = '/api/public/otel/v1/traces';
const TRACE_EXPORT_FAILED = 'trace export failed';
// Langfuse v4 shows directly sent spans at once only with this header; older versions ignore it.
// https://langfuse.com/docs/opentelemetry/get-started
const INGESTION_VERSION_HEADER = 'x-langfuse-ingestion-version';
const INGESTION_VERSION = '4';

const basicAuthOf = ({ publicKey, secretKey }: LangfuseSettings): string =>
  `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`;

// Logs a failed export by its span count alone, and hands the processor a result without the
// error: that error can quote the URL and the Authorization header.
const reportingFailures = ({
  exporter,
  logger,
}: {
  exporter: SpanExporter;
  logger: Logger;
}): SpanExporter => ({
  export: (spans, resultCallback) => {
    exporter.export(spans, ({ code }) => {
      if (code === ExportResultCode.FAILED) {
        logger.warn({ spans: spans.length }, TRACE_EXPORT_FAILED);
      }

      resultCallback({ code });
    });
  },
  shutdown: () => exporter.shutdown(),
  forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
});

export const createLangfuseTracing = ({
  settings,
  logger,
  runLogUrlOf,
  exportTimeoutMs = TRACE_EXPORT_TIMEOUT_MS,
}: {
  settings: LangfuseSettings;
  logger: Logger;
  runLogUrlOf: (input: { runId: number }) => string;
  exportTimeoutMs?: number;
}): RunTracingPort => {
  // The URL is given whole: the exporter appends no signal path to a `url` set in code.
  const exporter = new OTLPTraceExporter({
    url: `${withoutTrailingSlash({ url: settings.baseUrl })}${OTLP_TRACES_PATH}`,
    headers: {
      Authorization: basicAuthOf(settings),
      [INGESTION_VERSION_HEADER]: INGESTION_VERSION,
    },
    timeoutMillis: exportTimeoutMs,
  });
  const spanProcessor = new BatchSpanProcessor({
    exporter: reportingFailures({ exporter, logger }),
    maxQueueSize: TRACE_QUEUE_MAX_SPANS,
    maxExportBatchSize: TRACE_EXPORT_BATCH_MAX_SPANS,
    scheduledDelayMillis: TRACE_EXPORT_DELAY_MS,
    exportTimeoutMillis: exportTimeoutMs,
  });

  return createOtelRunTracing({ spanProcessor, logger, runLogUrlOf });
};
