import type { Knex } from 'knex';

import type { GithubDelivery, GithubWebhook, WebhookOutcome } from '../entities/github-webhook.ts';
import * as githubIntakeManager from '../managers/github/github-intake-manager.ts';
import type { Logger } from '../types.ts';

export const receiveDelivery = ({
  db,
  log,
  owner,
  delivery,
  webhook,
}: {
  db: Knex;
  log: Logger;
  owner: string;
  delivery: GithubDelivery;
  webhook: GithubWebhook;
}): Promise<WebhookOutcome> =>
  githubIntakeManager.receiveDelivery({ db, log, owner, delivery, webhook });
