import type { Knex } from 'knex';
import { afterEach, describe, expect, it } from 'vitest';

import { createLangfuseTracing } from '../../src/adapters/tracing/langfuse-tracing-adapter.ts';
import type { RunTracingPort } from '../../src/entities/run-tracing.ts';
import { startFakeLangfuse, type FakeLangfuse } from '../support/fake-langfuse.ts';
import { ISSUE } from '../support/fake-run-ports.ts';
import { headlessAgent, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { loggerCapture } from '../support/model-proxy-fixtures.ts';
import { TRACE_ID, meteringModelAccess } from '../support/run-tracing-fixtures.ts';
import { checkFailing, checksReturning } from '../support/session-loop-fixtures.ts';
import { RUN_LOG_URL, captureTraces } from '../support/trace-capture.ts';

const PLANTED = 'sk-ant-planted-0123456789abcdef';
// Free text the agent, the check and the issue put in the run, besides the planted secret.
const PLANTED_FREE_TEXT = ['agent output', 'agent error', 'finished with', 'FAIL:'];
const SPAN_NAME_ON_THE_WIRE = 'model call';
const SERVICE_NAME_ON_THE_WIRE = 'agent-factory-worker';

// Session 1 says it finished, and its check fails; session 2 throws; session 3 finishes and passes.
const plantingAgent = () => {
  let sessions = 0;

  return headlessAgent({
    workTicket: ({ writeLog }) => {
      sessions += 1;
      writeLog(`agent output: ${PLANTED}`);

      if (sessions === 2) {
        return Promise.reject(new Error(`agent error: ${PLANTED}`));
      }

      return Promise.resolve({ status: 'succeeded', message: `finished with ${PLANTED}` });
    },
  });
};

const plantedRun = ({ db, tracing }: { db: Knex; tracing: RunTracingPort }) =>
  runScenario({
    db,
    traceId: TRACE_ID,
    agent: plantingAgent(),
    ports: {
      tracing,
      modelAccess: meteringModelAccess(),
      github: { fetchIssue: () => Promise.resolve({ ...ISSUE, body: `Use ${PLANTED}` }) },
      sandbox: checksReturning({
        results: [checkFailing({ rawOutputTail: `FAIL: ${PLANTED}` })],
      }),
    },
  });

describe('workClaimedHeadlessRun: what a trace may carry', () => {
  const db = useMigratedDatabase();
  const servers: FakeLangfuse[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  it("no exported span carries the issue text, the agent's output or a planted secret", async () => {
    const capture = captureTraces();

    const { run } = await plantedRun({ db, tracing: capture.tracing });

    const spans = capture.spans();
    const exported = JSON.stringify(
      spans.map(({ name, attributes, events, status }) => ({ name, attributes, events, status })),
    );

    expect(run?.status).toBe('succeeded');
    expect(spans.filter((span) => span.name === 'session')).toHaveLength(3);
    expect(exported).not.toContain(PLANTED);
    expect(exported).not.toContain(ISSUE.title);
  });

  // The in-memory check sees only a span's name, attributes, events and status; the bytes also
  // hold its links, resource and scope.
  it('the bytes sent to Langfuse carry no planted secret, free text or issue text', async () => {
    const server = await startFakeLangfuse({ behavior: 'accept' });
    const tracing = createLangfuseTracing({
      settings: { baseUrl: server.url, publicKey: 'pk-lf-test', secretKey: 'sk-lf-test' },
      logger: loggerCapture(),
      runLogUrlOf: () => RUN_LOG_URL,
    });

    servers.push(server);

    const { run } = await plantedRun({ db, tracing });

    await tracing.shutdown();

    const sent = Buffer.concat(server.seen.map(({ body }) => body));

    expect(run?.status).toBe('succeeded');
    expect(sent.includes(SPAN_NAME_ON_THE_WIRE)).toBe(true);
    expect(sent.includes(SERVICE_NAME_ON_THE_WIRE)).toBe(true);
    for (const text of [PLANTED, ISSUE.title, ...PLANTED_FREE_TEXT]) {
      expect(sent.includes(text)).toBe(false);
    }
  });
});
