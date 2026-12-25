import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import type { GatePort, RunGate } from '../../src/entities/run-isolation.ts';
import type { RunContext } from '../../src/managers/github/run-pipeline/context.ts';
import {
  HOST_SYNC_INTERVAL_MS,
  startHostSync,
} from '../../src/managers/github/run-pipeline/host-sync.ts';
import * as networkRequestManager from '../../src/managers/network-request-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { fakeGate, type FakeGate } from '../support/fake-gate.ts';
import { fakeRunPorts } from '../support/fake-run-ports.ts';
import {
  claimConfiguredRun,
  headlessAgent,
  readEvents,
  runHeadless,
} from '../support/github-run-fixtures.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';

const REPO_HOST = 'registry.npmjs.org';
const ASKED_HOSTS = ['one.example.com', 'two.example.com', 'three.example.com'];
const WITHIN = { timeout: HOST_SYNC_INTERVAL_MS * 2, interval: 20 };
const TEST_TIMEOUT_MS = 30_000;

// A gate whose refusals the test reports whenever it likes.
const refusingGate = () => {
  const gate: FakeGate = fakeGate();
  let report: Parameters<GatePort['open']>[0]['onRefusedHost'] = () => undefined;
  const port: GatePort = {
    open: (input) => {
      report = input.onRefusedHost;

      return gate.port.open(input);
    },
  };

  return { gate, port, refuse: (host: string) => report({ host }) };
};

describe('workClaimedHeadlessRun: refused hosts', () => {
  const db = useMigratedDatabase();

  const readRequests = () =>
    db(DbTables.NetworkRequests)
      .orderBy('id')
      .select<{ id: string; host: string; status: string }[]>('id', 'host', 'status');

  const hostEvents = async ({ ticketId }: { ticketId: number }) =>
    (await readEvents({ db, ticketId })).filter(({ type }) => type === 'host_refused');

  const decide = async ({ host, status }: { host: string; status: 'allowed' | 'denied' }) => {
    const row = (await readRequests()).find((request) => request.host === host);

    await networkRequestManager.decideOne({
      db,
      id: Number(row!.id),
      status,
      decidedBy: 'owner',
    });
  };

  it('records one request and one event without the host, up to the cap', async () => {
    const claim = await claimConfiguredRun({ db });
    const { port, refuse } = refusingGate();
    const fake = fakeRunPorts({ gate: port });
    const agent = headlessAgent({
      workTicket: async () => {
        for (const host of [ASKED_HOSTS[0]!, ...ASKED_HOSTS, 'four.example.com']) {
          refuse(host);
        }

        await vi.waitFor(async () => expect(await readRequests()).toHaveLength(3), WITHIN);
        await vi.waitFor(async () => {
          expect(await hostEvents({ ticketId: claim.ticket.id })).toHaveLength(3);
        }, WITHIN);

        return { status: 'succeeded', message: 'done' };
      },
    });

    await runHeadless({ db, claim, fake, agent });

    const requests = await readRequests();
    const events = await hostEvents({ ticketId: claim.ticket.id });

    expect(requests.map(({ host }) => host)).toEqual(ASKED_HOSTS);
    expect(events.map(({ payload }) => payload)).toEqual(
      requests.map(({ id }) => ({ requestId: Number(id) })),
    );
    expect(JSON.stringify(events)).not.toContain('example.com');
    expect(fake.lines).toContain('Refused a request to four.example.com');
  });

  it(
    'gives the running gate a host once it is allowed, never a denied one, and stops with the run',
    async () => {
      const claim = await claimConfiguredRun({ db });

      await db(DbTables.Repos).update({ allowed_hosts: [REPO_HOST] });
      const { gate, port, refuse } = refusingGate();
      const fake = fakeRunPorts({ gate: port });
      const agent = headlessAgent({
        workTicket: async () => {
          refuse(ASKED_HOSTS[0]!);
          refuse(ASKED_HOSTS[1]!);
          await vi.waitFor(async () => expect(await readRequests()).toHaveLength(2), WITHIN);
          await decide({ host: ASKED_HOSTS[1]!, status: 'denied' });
          await decide({ host: ASKED_HOSTS[0]!, status: 'allowed' });
          await vi.waitFor(() => expect(gate.hostLists).toHaveLength(1), WITHIN);

          return { status: 'succeeded', message: 'done' };
        },
      });

      await runHeadless({ db, claim, fake, agent });
      await networkRequestManager.recordRefusal({
        db,
        runId: claim.run.id,
        ticketId: claim.ticket.id,
        host: ASKED_HOSTS[2]!,
      });
      await decide({ host: ASKED_HOSTS[2]!, status: 'allowed' });
      await sleep(HOST_SYNC_INTERVAL_MS + 500);

      expect(gate.hostLists).toEqual([[REPO_HOST, ASKED_HOSTS[0]]]);
    },
    TEST_TIMEOUT_MS,
  );

  it('opens the gate with a host an earlier run of the ticket was granted', async () => {
    const claim = await claimConfiguredRun({ db });

    await networkRequestManager.recordRefusal({
      db,
      runId: claim.run.id,
      ticketId: claim.ticket.id,
      host: ASKED_HOSTS[0]!,
    });
    await decide({ host: ASKED_HOSTS[0]!, status: 'allowed' });
    const gate = fakeGate();

    await runHeadless({ db, claim, fake: fakeRunPorts({ gate: gate.port }) });

    expect(gate.opened[0]!.hosts).toEqual([ASKED_HOSTS[0]]);
  });

  it(
    'logs a failed reload by code and tries again',
    async () => {
      const claim = await claimConfiguredRun({ db });
      const warn = vi.fn();
      const setHosts = vi
        .fn<RunGate['setHosts']>()
        .mockRejectedValueOnce(Object.assign(new Error('secret'), { code: 'ENOENT' }))
        .mockResolvedValue(undefined);
      const ctx = {
        db,
        claim,
        repo: { allowedHosts: [REPO_HOST] },
        logger: { warn },
      } as unknown as RunContext;
      const sync = startHostSync({ ctx, gate: { setHosts } as unknown as RunGate, hosts: [] });

      await vi.waitFor(() => expect(setHosts).toHaveBeenCalledTimes(2), {
        timeout: HOST_SYNC_INTERVAL_MS * 3,
      });
      await sync.stop();

      expect(warn).toHaveBeenCalledWith(
        { code: 'ENOENT', runId: claim.run.id },
        'host sync failed',
      );
    },
    TEST_TIMEOUT_MS,
  );
});
