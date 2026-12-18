import { afterEach, describe, expect, it } from 'vitest';

import { createLangfuseTracing } from '../../src/adapters/tracing/langfuse-tracing-adapter.ts';
import { createNoTracing } from '../../src/adapters/tracing/no-tracing-adapter.ts';
import {
  TRACE_EXPORT_BATCH_MAX_SPANS,
  TRACE_SHUTDOWN_TIMEOUT_MS,
} from '../../src/adapters/tracing/tracing-limits.ts';
import {
  REFUSAL_BODY,
  startFakeLangfuse,
  type FakeLangfuse,
  type LangfuseBehavior,
} from '../support/fake-langfuse.ts';
import { emptyTables, useMigratedDatabase } from '../support/integration-db.ts';
import { loggerCapture } from '../support/model-proxy-fixtures.ts';
import { RUN_LOG_URL } from '../support/trace-capture.ts';
import { tracedRunOutcome } from '../support/traced-run-fixtures.ts';

const PUBLIC_KEY = 'pk-lf-test';
const SECRET_KEY = 'sk-lf-test-secret-do-not-echo';
// Short enough that a hanging server is given up on well inside the test's own timeout.
const SHORT_EXPORT_TIMEOUT_MS = 300;
const EXPORT_FAILED = 'trace export failed';

describe('workClaimedHeadlessRun: a Langfuse outage', () => {
  const db = useMigratedDatabase();
  const servers: FakeLangfuse[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  // Enough model calls in each session to fill the first export batch before the run is over,
  // so an export is under way, unanswered or turned down, while the run is still working.
  const callsPerSession = TRACE_EXPORT_BATCH_MAX_SPANS;

  it.each<LangfuseBehavior>(['hang', 'refuse'])(
    'a Langfuse that does not accept spans (%s) changes neither the run nor its timeline, and a stop stays bounded',
    async (behavior) => {
      const untraced = await tracedRunOutcome({ db, tracing: createNoTracing(), callsPerSession });

      await emptyTables({ db });

      const server = await startFakeLangfuse({ behavior });
      const tracingLogger = loggerCapture();
      const tracing = createLangfuseTracing({
        settings: { baseUrl: server.url, publicKey: PUBLIC_KEY, secretKey: SECRET_KEY },
        logger: tracingLogger,
        runLogUrlOf: () => RUN_LOG_URL,
        exportTimeoutMs: SHORT_EXPORT_TIMEOUT_MS,
      });

      servers.push(server);

      const traced = await tracedRunOutcome({ db, tracing, callsPerSession });
      const stoppedAt = performance.now();

      await expect(tracing.shutdown()).resolves.toBeUndefined();

      // Under the hard bound only if the exporter's own, shorter timeout did the work.
      expect(performance.now() - stoppedAt).toBeLessThan(TRACE_SHUTDOWN_TIMEOUT_MS);
      expect(untraced.outcome.status).toBe('succeeded');
      expect(traced.outcome).toEqual(untraced.outcome);
      expect(traced.logger.entries).toEqual([]);
      expect(server.seen.length).toBeGreaterThan(0);
      expect(tracingLogger.entries.length).toBeGreaterThan(0);
      for (const entry of tracingLogger.entries) {
        expect(entry.message).toBe(EXPORT_FAILED);
        expect(Object.keys(entry.details)).toEqual(['spans']);
      }
      for (const secret of [REFUSAL_BODY, SECRET_KEY, 'Basic']) {
        expect(tracingLogger.text()).not.toContain(secret);
      }
    },
  );
});
