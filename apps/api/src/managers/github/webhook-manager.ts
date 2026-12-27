import type { Knex } from 'knex';

import { withTransaction } from '../../adapters/postgres-adapter.ts';
import type {
  GithubDelivery,
  GithubWebhook,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import type { Logger } from '../../types.ts';
import * as deliveryManager from '../delivery-manager.ts';
import * as issueStateManager from './issue-state-manager.ts';
import * as installationManager from './installation-manager.ts';
import * as outcomeManager from './outcome-manager.ts';
import * as reviewTriggerManager from './review-trigger-manager.ts';
import * as triggerManager from './trigger-manager.ts';

// Every line a delivery logs names the delivery, so a refusal can be matched to GitHub's own
// delivery log without each handler repeating the fields.
const bindDelivery = ({ log, delivery }: { log: Logger; delivery: GithubDelivery }): Logger => {
  const { deliveryId, event, action } = delivery;
  const fields = { deliveryId, event, action };

  return {
    info: (details, message) => log.info({ ...fields, ...details }, message),
    warn: (details, message) => log.warn({ ...fields, ...details }, message),
    error: (details, message) => log.error({ ...fields, ...details }, message),
  };
};

// No default: a new webhook kind is a compile error here until it is handled or ignored.
const dispatch = async ({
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
}): Promise<WebhookOutcome> => {
  const deliveryLog = bindDelivery({ log, delivery });

  switch (webhook.kind) {
    case 'installation_added':
      return installationManager.connectRepos({ db, log: deliveryLog, owner, webhook });
    case 'installation_removed':
      return installationManager.disconnectRepos({ db, webhook });
    case 'issue_labeled':
      return triggerManager.triggerFromLabel({
        db,
        log: deliveryLog,
        delivery,
        webhook,
        appBotLogin,
      });
    case 'issue_closed':
      return issueStateManager.closeTicket({ db, delivery, webhook });
    case 'issue_reopened':
      return issueStateManager.reopenTicket({ db, delivery, webhook });
    case 'pull_request_closed':
      return outcomeManager.recordPullRequestClosed({ db, delivery, webhook });
    case 'pull_request_review':
      return reviewTriggerManager.queueReviewRound({ db, log: deliveryLog, delivery, webhook });
    case 'ping':
    case 'ignored':
      return 'ignored';
  }
};

// The delivery row and what the delivery does commit together: a crash rolls the row back, so
// GitHub's own redelivery is processed normally instead of answering 'duplicate'.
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
  withTransaction({
    db,
    callback: async (trx): Promise<WebhookOutcome> => {
      const isNew = await deliveryManager.createOne({ db: trx, delivery });

      if (!isNew) {
        return 'duplicate';
      }

      return dispatch({ db: trx, log, owner, appBotLogin, delivery, webhook });
    },
  });
