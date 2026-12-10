import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import type { GithubDelivery } from '../entities/github-webhook.ts';
import { DbTables } from './db-tables.ts';

type NewDeliveryRow = {
  delivery_id: string;
  event: string;
  action: string | null;
};

const transform = ({ delivery }: { delivery: GithubDelivery }): NewDeliveryRow => ({
  delivery_id: delivery.deliveryId,
  event: delivery.event,
  action: delivery.action,
});

// The unique delivery_id decides a redelivery, never a read first: a concurrent loser waits for
// the winner's commit and then inserts nothing, or inserts if the winner rolled back.
export const createOne = async ({
  db,
  delivery,
}: {
  db: DbExecutor;
  delivery: GithubDelivery;
}): Promise<boolean> => {
  const rows = await db(DbTables.Deliveries)
    .insert(transform({ delivery }))
    .onConflict('delivery_id')
    .ignore()
    .returning<{ id: number }[]>('id');

  return rows.length > 0;
};
