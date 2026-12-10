import type { Knex } from 'knex';

import type { GithubDelivery } from '../entities/github-webhook.ts';
import * as deliveryRepository from '../repositories/delivery-repository.ts';

// False when the delivery id was already stored. The one way other managers reach deliveries,
// so the table has a single owner even while every call only passes through.
export const createOne = ({
  db,
  delivery,
}: {
  db: Knex;
  delivery: GithubDelivery;
}): Promise<boolean> => deliveryRepository.createOne({ db, delivery });
