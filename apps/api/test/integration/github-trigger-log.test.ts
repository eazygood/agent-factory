import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GithubWebhookOf } from '../../src/entities/github-webhook.ts';
import * as webhookManager from '../../src/managers/github/webhook-manager.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { useApiApp } from '../support/api-app.ts';
import {
  TRIGGER_ISSUE_NUMBER,
  TRIGGER_REPO,
  connectTriggerRepo,
  seedFinishedRuns,
} from '../support/github-trigger-fixtures.ts';
import { TEST_OWNER, WEBHOOK_ENV } from '../support/github-webhook-fixtures.ts';

const STRANGER = 'stranger';
const MIXED_CASE_LABEL = 'FACTORY';
const DELIVERY = { deliveryId: 'trigger-log-1', event: 'issues', action: 'labeled' };

const labeled = ({
  label = MIXED_CASE_LABEL,
  sender = TEST_OWNER,
}: { label?: string; sender?: string } = {}): GithubWebhookOf<'issue_labeled'> => ({
  kind: 'issue_labeled',
  repository: { githubId: TRIGGER_REPO.id, owner: TEST_OWNER, name: TRIGGER_REPO.name },
  label,
  sender,
  issue: { number: TRIGGER_ISSUE_NUMBER, title: 'Secret title', body: 'Secret body', labels: [] },
});

describe('github factory label trigger logging', () => {
  const { app } = useApiApp({ env: WEBHOOK_ENV });
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const receive = ({ webhook }: { webhook: GithubWebhookOf<'issue_labeled'> }) =>
    webhookManager.receiveDelivery({
      db: app().db,
      log,
      owner: TEST_OWNER,
      appBotLogin: null,
      delivery: DELIVERY,
      webhook,
    });
  const expectOneIgnoredLine = ({ sender, reason }: { sender: string; reason: string }) => {
    expect(log.info).toHaveBeenCalledExactlyOnceWith(
      {
        ...DELIVERY,
        repo: `${TEST_OWNER}/${TRIGGER_REPO.name}`,
        issue: TRIGGER_ISSUE_NUMBER,
        sender,
        reason,
      },
      expect.any(String),
    );
    expect(JSON.stringify(log.info.mock.calls)).not.toMatch(
      new RegExp(`${MIXED_CASE_LABEL}|Secret`),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs an unknown repo with the delivery and the reason, never the label or the text', async () => {
    const outcome = await receive({ webhook: labeled() });

    expect(outcome).toBe('ignored');
    expectOneIgnoredLine({ sender: TEST_OWNER, reason: 'repo_not_connected' });
  });

  describe('with a connected repo', () => {
    beforeEach(async () => {
      await connectTriggerRepo({ app: app() });
    });

    it('logs a sender outside the allowlist', async () => {
      const outcome = await receive({ webhook: labeled({ sender: STRANGER }) });

      expect(outcome).toBe('ignored');
      expectOneIgnoredLine({ sender: STRANGER, reason: 'sender_not_allowed' });
    });

    it('logs the daily cap', async () => {
      await seedFinishedRuns({ db: app().db, count: MAX_RUNS_PER_REPO_PER_DAY });

      const outcome = await receive({ webhook: labeled() });

      expect(outcome).toBe('ignored');
      expectOneIgnoredLine({ sender: TEST_OWNER, reason: 'daily_cap' });
    });

    it('logs nothing for another label', async () => {
      const outcome = await receive({ webhook: labeled({ label: 'bug' }) });

      expect(outcome).toBe('ignored');
      expect(log.info).not.toHaveBeenCalled();
    });

    it('logs nothing when it queues a run', async () => {
      const outcome = await receive({ webhook: labeled() });

      expect(outcome).toBe('handled');
      expect(log.info).not.toHaveBeenCalled();
    });
  });
});
