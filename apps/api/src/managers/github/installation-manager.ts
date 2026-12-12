import type { Knex } from 'knex';

import type { GithubWebhookOf, WebhookOutcome } from '../../entities/github-webhook.ts';
import type { Logger } from '../../types.ts';
import * as repoManager from '../repo-manager.ts';

const NOT_OWNER_REASON = 'not_owner';

// Only the owner's installations connect repos; the owner and the login are both lowercased
// at the boundary, so they compare as they are. Anyone can install the app, so every other
// account is ignored, and what is logged is the login, never the payload.
export const connectRepos = async ({
  db,
  log,
  owner,
  webhook,
}: {
  db: Knex;
  log: Logger;
  owner: string;
  webhook: GithubWebhookOf<'installation_added'>;
}): Promise<WebhookOutcome> => {
  const { accountLogin, installationId, repositories } = webhook;

  if (accountLogin !== owner) {
    log.info({ accountLogin, reason: NOT_OWNER_REASON }, 'Installation ignored');
    return 'ignored';
  }

  for (const repo of repositories) {
    await repoManager.upsertConnected({ db, repo, installationId, owner });
  }

  return 'handled';
};

// Not gated on the owner: a removal only ever touches repos already tied to this installation.
export const disconnectRepos = async ({
  db,
  webhook,
}: {
  db: Knex;
  webhook: GithubWebhookOf<'installation_removed'>;
}): Promise<WebhookOutcome> => {
  const { installationId, githubIds } = webhook;

  await repoManager.updateManyStatus({ db, installationId, githubIds, status: 'disconnected' });

  return 'handled';
};
