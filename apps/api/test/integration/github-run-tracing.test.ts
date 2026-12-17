import { describe, expect, it } from 'vitest';

import { createNoTracing } from '../../src/adapters/tracing/no-tracing-adapter.ts';
import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import type { RunTracingPort } from '../../src/entities/run-tracing.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { PULL_REQUEST } from '../support/fake-run-ports.ts';
import { headlessAgent, runScenario } from '../support/github-run-fixtures.ts';
import { emptyTables, useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';
import { TRACE_ID, meteringModelAccess, throwingTracing } from '../support/run-tracing-fixtures.ts';
import { checkFailing, checksReturning } from '../support/session-loop-fixtures.ts';
import { captureTraces, metadataOf, onlySpanNamed, spansNamed } from '../support/trace-capture.ts';

const REMOTE_ROOT_SPAN_ID = '0123456789abcdef';
const SPANS_OF_A_ONE_SESSION_RUN = 6;
const SWEEPER = 'sweeper-1';
const NO_LEASE_MS = 0;
const FAILED_ONCE = 'Check "tests" failed (exit 1)';

describe('workClaimedHeadlessRun: tracing', () => {
  const db = useMigratedDatabase();

  const tracedRun = ({ tracing }: { tracing: RunTracingPort }) =>
    runScenario({
      db,
      traceId: TRACE_ID,
      ports: {
        tracing,
        modelAccess: meteringModelAccess(),
        sandbox: checksReturning({ results: [checkFailing()] }),
      },
    });

  it('a run that passes its checks has one claim, one session with its calls and checks, and publish', async () => {
    const capture = captureTraces();

    const { run } = await runScenario({
      db,
      traceId: TRACE_ID,
      ports: { tracing: capture.tracing, modelAccess: meteringModelAccess() },
    });

    const all = capture.spans();
    const claim = onlySpanNamed({ spans: all, name: 'claim' });
    const session = onlySpanNamed({ spans: all, name: 'session' });
    const calls = spansNamed({ spans: all, name: 'model call' });
    const check = onlySpanNamed({ spans: all, name: 'check' });
    const publish = onlySpanNamed({ spans: all, name: 'publish' });

    expect(run?.status).toBe('succeeded');
    expect(all).toHaveLength(SPANS_OF_A_ONE_SESSION_RUN);
    expect(calls).toHaveLength(2);
    expect(all.every((span) => span.spanContext().traceId === TRACE_ID)).toBe(true);
    expect(claim.parentSpanContext?.spanId).toBe(REMOTE_ROOT_SPAN_ID);
    expect(session.parentSpanContext?.spanId).toBe(claim.spanContext().spanId);
    for (const child of [...calls, check]) {
      expect(child.parentSpanContext?.spanId).toBe(session.spanContext().spanId);
    }
    expect(publish.parentSpanContext?.spanId).toBe(claim.spanContext().spanId);
    expect(metadataOf({ span: claim, key: 'status' })).toBe('succeeded');
    expect(metadataOf({ span: claim, key: 'pullRequestNumber' })).toBe(PULL_REQUEST.number);
    expect(capture.logger.entries).toEqual([]);
  });

  it('a run whose check fails once has a repair session', async () => {
    const capture = captureTraces();

    const { run } = await tracedRun({ tracing: capture.tracing });

    const sessions = spansNamed({ spans: capture.spans(), name: 'session' });

    expect(run?.status).toBe('succeeded');
    expect(sessions.map((span) => metadataOf({ span, key: 'kind' }))).toEqual(['first', 'repair']);
    expect(metadataOf({ span: sessions[0]!, key: 'failure' })).toBe(FAILED_ONCE);
    expect(metadataOf({ span: sessions[1]!, key: 'failure' })).toBeUndefined();
    expect(spansNamed({ spans: capture.spans(), name: 'check' })).toHaveLength(2);
  });

  it('a run claimed without a trace id records nothing', async () => {
    const capture = captureTraces();

    const { claim, run } = await runScenario({
      db,
      ports: { tracing: capture.tracing, modelAccess: meteringModelAccess() },
    });

    expect(claim.run.traceId).toBeNull();
    expect(run?.status).toBe('succeeded');
    expect(capture.spans()).toEqual([]);
  });

  it('a lost lease ends the claim as lease_lost', async () => {
    const capture = captureTraces();
    const agent = headlessAgent({
      workTicket: async () => {
        await sweepExpiredRuns({
          db,
          agent: HEADLESS_AGENT_NAME,
          leaseMs: NO_LEASE_MS,
          actor: SWEEPER,
        });

        return { status: 'succeeded', message: 'done' };
      },
    });

    const { run } = await runScenario({
      db,
      agent,
      traceId: TRACE_ID,
      ports: { tracing: capture.tracing },
    });

    const claim = onlySpanNamed({ spans: capture.spans(), name: 'claim' });

    expect(run).toBeNull();
    expect(metadataOf({ span: claim, key: 'status' })).toBe('lease_lost');
    expect(capture.spans().every((span) => span.ended)).toBe(true);
  });

  it("a trace whose every method throws leaves the run's outcome and events unchanged", async () => {
    const outcomeOf = async ({ tracing }: { tracing: RunTracingPort }) => {
      const { claim, run, events } = await tracedRun({ tracing });
      const row = await readRunRow({ db, runId: claim.run.id });

      return {
        status: run?.status,
        events,
        pullRequest: { number: row.pull_request_number, url: row.pull_request_url },
      };
    };

    const untraced = await outcomeOf({ tracing: createNoTracing() });

    await emptyTables({ db });

    const traced = await outcomeOf({ tracing: throwingTracing() });

    expect(untraced.status).toBe('succeeded');
    expect(traced).toEqual(untraced);
  });
});
