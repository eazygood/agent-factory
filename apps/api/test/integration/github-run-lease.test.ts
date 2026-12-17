import { describe, expect, it, vi } from 'vitest';

import { HEADLESS_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { sweepExpiredRuns } from '../../src/managers/run-lease-manager.ts';
import { MERGE_COMMIT, PULL_REQUEST, fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  finishedMessages,
  headlessAgent,
  readEvents,
  readStage,
  runHeadless,
  runScenario,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRow } from '../support/run-lease-fixtures.ts';

const SWEEPER = 'sweeper-1';
const NO_LEASE_MS = 0;
const PUBLISH_CLONE = 2;

type PortOverrides = Parameters<typeof runScenario>[0]['ports'];

describe('workClaimedHeadlessRun: lease lost to the sweep', () => {
  const db = useMigratedDatabase();

  const sweep = () =>
    sweepExpiredRuns({ db, agent: HEADLESS_AGENT_NAME, leaseMs: NO_LEASE_MS, actor: SWEEPER });

  // The sweeper expires the lease while the worker is inside this very call.
  const sweepingOnCall = <Result>({ call = 1, result }: { call?: number; result: Result }) => {
    let calls = 0;

    return async (): Promise<Result> => {
      calls += 1;

      if (calls === call) {
        await sweep();
      }

      return result;
    };
  };

  const lostLease = async ({ ports }: { ports: PortOverrides }) => {
    const scenario = await runScenario({ db, ports });

    return {
      ...scenario,
      row: await readRunRow({ db, runId: scenario.claim.run.id }),
      stage: await readStage({ db, ticketId: scenario.claim.ticket.id }),
    };
  };

  // The run has a session left, so the sweep requeues it; the old owner finishes nothing.
  const expectRequeuedOnce = ({ events }: { events: Awaited<ReturnType<typeof readEvents>> }) => {
    expect(events.filter(({ type }) => type === 'run_requeued')).toHaveLength(1);
    expect(finishedMessages({ events })).toEqual([]);
  };

  const expectSweptOnce = ({ run, row, stage, events }: Awaited<ReturnType<typeof lostLease>>) => {
    expect(run).toBeNull();
    expect(row.status).toBe('queued');
    expect(stage).toBe('queued');
    expectRequeuedOnce({ events });
  };

  it('pushes nothing when the sweep lands during the publish clone', async () => {
    const lost = await lostLease({
      ports: { git: { cloneBranch: sweepingOnCall({ call: PUBLISH_CLONE, result: undefined }) } },
    });

    expectSweptOnce(lost);
    expect(lost.fake.namesOf()).not.toContain('git.pushCommit');
    expect(lost.fake.namesOf()).not.toContain('github.openPullRequest');
  });

  it('records and pushes nothing when the sweep lands while the commit is made', async () => {
    const lost = await lostLease({
      ports: { git: { createCommitFromTree: sweepingOnCall({ result: MERGE_COMMIT }) } },
    });

    expectSweptOnce(lost);
    expect(lost.row.pushed_commits).toEqual([]);
    expect(lost.fake.namesOf()).not.toContain('git.pushCommit');
    expect(lost.fake.namesOf()).not.toContain('github.openPullRequest');
  });

  it('opens no pull request when the sweep lands during the push, and names the branch', async () => {
    const lost = await lostLease({
      ports: { git: { pushCommit: sweepingOnCall({ result: undefined }) } },
    });

    expectSweptOnce(lost);
    expect(lost.fake.namesOf()).not.toContain('github.openPullRequest');
    expect(lost.fake.lines).toContain(`Pushed branch ${lost.branch}`);
    expect(lost.row.branch).toBe(lost.branch);
  });

  it('records no pull request when the sweep lands while it is being opened', async () => {
    const lost = await lostLease({
      ports: { github: { openPullRequest: sweepingOnCall({ result: PULL_REQUEST }) } },
    });

    expectSweptOnce(lost);
    expect(lost.events.map(({ type }) => type)).not.toContain('pull_request_opened');
    expect(lost.row).toMatchObject({ pull_request_number: null, pull_request_url: null });
    expect(lost.fake.namesOf()).not.toContain('github.requestReview');
    expect(lost.fake.namesOf()).not.toContain('workspace.remove');
    expect(lost.fake.lines.some((line) => line.includes(PULL_REQUEST.url))).toBe(true);
  });

  it('keeps the pull request it recorded when the sweep lands during the review request', async () => {
    const lost = await lostLease({
      ports: { github: { requestReview: sweepingOnCall({ result: undefined }) } },
    });

    expectSweptOnce(lost);
    expect(lost.events.map(({ type }) => type)).not.toContain('pull_request_opened');
    expect(lost.row).toMatchObject({
      pull_request_number: PULL_REQUEST.number,
      pull_request_url: PULL_REQUEST.url,
    });
    expect(lost.fake.namesOf()).not.toContain('workspace.remove');
  });

  it('never starts the agent when the sweep lands during the first clone', async () => {
    const workTicket = vi.fn();
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts({
      git: { cloneBranch: sweepingOnCall({ result: undefined }) },
    });

    const run = await runHeadless({ db, claim, fake, agent: headlessAgent({ workTicket }) });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run).toBeNull();
    expect(workTicket).not.toHaveBeenCalled();
    expectRequeuedOnce({ events });
  });

  it('pushes nothing when the sweep lands during the agent', async () => {
    const claim = await claimConfiguredRun({ db });
    const fake = fakeRunPorts();
    const agent = headlessAgent({
      workTicket: async () => {
        await sweep();

        return { status: 'succeeded', message: 'done' };
      },
    });

    const run = await runHeadless({ db, claim, fake, agent });
    const events = await readEvents({ db, ticketId: claim.ticket.id });

    expect(run).toBeNull();
    expect(fake.namesOf()).not.toContain('git.pushCommit');
    expectRequeuedOnce({ events });
  });
});
