import { describe, expect, it, vi } from 'vitest';
import type { Knex } from 'knex';

import { runLeaseManager } from '../../src/managers/index.ts';
import { cleanOrphanContainers } from '../../src/worker/orphan-cleanup.ts';
import { containerOf, fakeJanitor } from '../support/fake-janitor.ts';

const ORPHAN = containerOf({ name: 'agent-factory-gate-1-ab', runId: 1 });
const ORPHAN_NETWORK = containerOf({ name: 'agent-factory-net-1-ab', runId: 1 });
const LIVE_NETWORK = containerOf({ name: 'agent-factory-net-2-cd', runId: 2 });

describe('cleanOrphanContainers, networks', () => {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const clean = async ({ janitor }: { janitor: ReturnType<typeof fakeJanitor>['port'] }) => {
    // Run 2 is live; everything else is an orphan.
    vi.spyOn(runLeaseManager, 'selectOrphanContainers').mockImplementation(({ containers }) =>
      Promise.resolve(containers.filter(({ runId }) => runId !== 2).map(({ name }) => name)),
    );
    await cleanOrphanContainers({
      db: {} as Knex,
      janitor,
      workerId: 'worker-test',
      leaseMs: 1_000,
      atStart: true,
      logger,
    });
  };

  it('removes an orphan container before its network, and keeps a live run network', async () => {
    const fake = fakeJanitor({ containers: [ORPHAN], networks: [ORPHAN_NETWORK, LIVE_NETWORK] });

    await clean({ janitor: fake.port });

    expect(fake.removals()).toEqual([[ORPHAN.name], [ORPHAN_NETWORK.name]]);
  });

  it('removes an orphan network that has no container left', async () => {
    const fake = fakeJanitor({ networks: [ORPHAN_NETWORK] });

    await clean({ janitor: fake.port });

    expect(fake.removals()).toEqual([[ORPHAN_NETWORK.name]]);
  });

  it('does not throw when a network cannot be removed', async () => {
    const fake = fakeJanitor({ networks: [ORPHAN_NETWORK] });

    await expect(
      clean({
        janitor: {
          ...fake.port,
          removeNetworks: () => Promise.reject(Object.assign(new Error('x'), { code: 1 })),
        },
      }),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalled();
  });
});
