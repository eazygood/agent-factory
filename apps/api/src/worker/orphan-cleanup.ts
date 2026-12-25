import type { Knex } from 'knex';

import { errorCodeOf } from '../entities/error-code.ts';
import type { ContainerJanitorPort, ManagedContainer } from '../entities/run-ports.ts';
import { runLeaseManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';

// Removes the containers no live run is working for. It never throws: a janitor that cannot reach
// docker must not stop the lease sweep. Only counts and an error code are logged, because names
// carry run ids and an error's text can carry anything docker or the database printed.
export const cleanOrphanContainers = async ({
  db,
  janitor,
  workerId,
  leaseMs,
  atStart,
  logger,
}: {
  db: Knex;
  janitor: ContainerJanitorPort;
  workerId: string;
  leaseMs: number;
  atStart: boolean;
  logger: Logger;
}): Promise<void> => {
  const orphansOf = (containers: ManagedContainer[]): Promise<string[]> =>
    runLeaseManager.selectOrphanContainers({ db, containers, workerId, atStart, leaseMs });

  try {
    const names = await orphansOf(await janitor.listManaged());

    if (names.length > 0) {
      await janitor.remove({ names });
      logger.info({ workerId, removed: names.length }, 'removed orphaned agent containers');
    }

    // After the containers: docker refuses to remove a network one is still attached to.
    const networks = await orphansOf(await janitor.listManagedNetworks());

    if (networks.length > 0) {
      await janitor.removeNetworks({ names: networks });
      logger.info({ workerId, removed: networks.length }, 'removed orphaned gate networks');
    }
  } catch (error: unknown) {
    logger.error({ code: errorCodeOf({ error }) }, 'container cleanup failed');
  }
};
