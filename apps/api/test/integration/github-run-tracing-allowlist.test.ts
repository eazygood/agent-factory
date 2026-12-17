import { describe, expect, it } from 'vitest';

import { ISSUE } from '../support/fake-run-ports.ts';
import { headlessAgent, runScenario } from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { TRACE_ID, meteringModelAccess } from '../support/run-tracing-fixtures.ts';
import { checkFailing, checksReturning } from '../support/session-loop-fixtures.ts';
import { captureTraces } from '../support/trace-capture.ts';

const PLANTED = 'sk-ant-planted-0123456789abcdef';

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

describe('workClaimedHeadlessRun: what a trace may carry', () => {
  const db = useMigratedDatabase();

  it("no exported span carries the issue text, the agent's output or a planted secret", async () => {
    const capture = captureTraces();

    const { run } = await runScenario({
      db,
      traceId: TRACE_ID,
      agent: plantingAgent(),
      ports: {
        tracing: capture.tracing,
        modelAccess: meteringModelAccess(),
        github: { fetchIssue: () => Promise.resolve({ ...ISSUE, body: `Use ${PLANTED}` }) },
        sandbox: checksReturning({
          results: [checkFailing({ rawOutputTail: `FAIL: ${PLANTED}` })],
        }),
      },
    });

    const spans = capture.spans();
    const exported = JSON.stringify(
      spans.map(({ name, attributes, events, status }) => ({ name, attributes, events, status })),
    );

    expect(run?.status).toBe('succeeded');
    expect(spans.filter((span) => span.name === 'session')).toHaveLength(3);
    expect(exported).not.toContain(PLANTED);
    expect(exported).not.toContain(ISSUE.title);
  });
});
