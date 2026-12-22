import type { Knex } from 'knex';

import type { GithubDelivery, GithubWebhook, WebhookOutcome } from '../entities/github-webhook.ts';
import { githubManager } from '../managers/index.ts';
import type { Logger } from '../types.ts';

export const receiveDelivery = ({
  db,
  log,
  owner,
  appBotLogin,
  delivery,
  webhook,
}: {
  db: Knex;
  log: Logger;
  owner: string;
  appBotLogin: string | null;
  delivery: GithubDelivery;
  webhook: GithubWebhook;
}): Promise<WebhookOutcome> =>
  githubManager.webhookManager.receiveDelivery({
    db,
    log,
    owner,
    appBotLogin,
    delivery,
    webhook,
  });
