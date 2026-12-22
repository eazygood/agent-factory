import type { Knex } from 'knex';

import { FACTORY_LABEL } from '../../entities/github-webhook.ts';
import type {
  GithubDelivery,
  GithubWebhookOf,
  WebhookOutcome,
} from '../../entities/github-webhook.ts';
import type { Logger } from '../../types.ts';
import * as triggerQueueManager from './trigger-queue-manager.ts';
import * as repoManager from '../repo-manager.ts';
import * as runManager from '../run-manager.ts';

// A soft cap, here and on a retry: the run count and the insert are separate statements, so two
// requests at once can both pass it.
export const MAX_RUNS_PER_REPO_PER_DAY = 20;

const IGNORED_REASONS = {
  repoNotConnected: 'repo_not_connected',
  senderNotAllowed: 'sender_not_allowed',
  dailyCap: 'daily_cap',
} as const;

// Runs inside the delivery's transaction, so a failure rolls back the delivery row with it.
// The label is attacker-influenced text: it is compared and never stored, logged or echoed.
export const triggerFromLabel = async ({
  db,
  log,
  delivery,
  webhook,
  appBotLogin,
}: {
  db: Knex;
  log: Logger;
  delivery: GithubDelivery;
  webhook: GithubWebhookOf<'issue_labeled'>;
  appBotLogin: string | null;
}): Promise<WebhookOutcome> => {
  if (webhook.label.toLowerCase() !== FACTORY_LABEL) {
    return 'ignored';
  }

  const { repository, sender, issue } = webhook;
  const ignore = ({ reason }: { reason: string }): WebhookOutcome => {
    const repoName = `${repository.owner}/${repository.name}`;

    log.info({ repo: repoName, issue: issue.number, sender, reason }, 'Label ignored');

    return 'ignored';
  };
  const repo = await repoManager.findOneByGithubId({ db, githubId: repository.githubId });

  if (repo?.status !== 'connected') {
    return ignore({ reason: IGNORED_REASONS.repoNotConnected });
  }

  // Only a holder of the App key can act as its bot, so its own label needs no allowlist entry.
  const isAppBot = appBotLogin !== null && sender === appBotLogin;

  if (!isAppBot && !repo.allowedSenders.includes(sender)) {
    return ignore({ reason: IGNORED_REASONS.senderNotAllowed });
  }

  const runsToday = await runManager.countCreatedInLastDayForRepo({ db, repoId: repo.id });

  if (runsToday >= MAX_RUNS_PER_REPO_PER_DAY) {
    return ignore({ reason: IGNORED_REASONS.dailyCap });
  }

  return triggerQueueManager.queueTicket({
    trigger: { db, delivery, webhook, repoId: repo.id },
  });
};
