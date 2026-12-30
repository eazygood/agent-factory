import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { ticketManager } from '../../src/managers/index.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  DASHBOARD_LINK,
  insertNotifiableEvent,
  ISSUE_LINK,
  notifyOwner,
  PULL_REQUEST_LINK,
  seedNotifiable,
  SEEDED_ISSUE_NUMBER,
  SEEDED_REPO,
  SEEDED_TICKET_ID,
  startNotifiedBot,
} from '../support/notification-fixtures.ts';
import { OWNER } from '../support/telegram-bot-harness.ts';

const TRY_AGAIN_BUTTON = [[{ text: 'Try again', data: `retry:${SEEDED_TICKET_ID}` }]];
const ISSUE_IN_REPO = `for issue #${SEEDED_ISSUE_NUMBER} in ${SEEDED_REPO}`;

describe('telegram notifications', () => {
  const db = useMigratedDatabase();

  const start = () => startNotifiedBot({ db });

  it('a failed run sends its fixed reason with Try again', async () => {
    const { ticketId, runId } = await seedNotifiable({ db });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, message: RUN_FAILURES.agentLimit });

    expect(await notifyOwner({ db, bot })).toBe(1);
    expect(bot.sent).toEqual([
      {
        chatId: OWNER.chatId,
        text: [
          `Run failed ${ISSUE_IN_REPO}.`,
          `Reason: ${RUN_FAILURES.agentLimit}`,
          `Issue: ${ISSUE_LINK}`,
          `Dashboard: ${DASHBOARD_LINK}`,
        ].join('\n'),
        buttons: TRY_AGAIN_BUTTON,
      },
    ]);
  });

  it('a failed run with a pull request links it, and a ticket that is no longer failed gets no Try again', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = await start();

    await ticketManager.updateOne({ db, ticketId, stage: 'queued' });
    await insertNotifiableEvent({ db, ticketId, runId, message: RUN_FAILURES.publishFailed });
    await notifyOwner({ db, bot });

    expect(bot.lastReply()?.text.split('\n')).toEqual([
      `Run failed ${ISSUE_IN_REPO}.`,
      `Reason: ${RUN_FAILURES.publishFailed}`,
      `Pull request: ${PULL_REQUEST_LINK}`,
      `Issue: ${ISSUE_LINK}`,
      `Dashboard: ${DASHBOARD_LINK}`,
    ]);
    expect(bot.lastReply()?.buttons).toBeUndefined();
  });

  it('a failed simulated run says SIMULATED and has no Try again', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, agent: SIMULATED_AGENT_NAME });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, simulated: true, message: 'Run failed' });
    await notifyOwner({ db, bot });

    expect(bot.sent).toHaveLength(1);
    expect(bot.lastReply()?.text).toMatch(/^SIMULATED: Run failed /);
    expect(bot.lastReply()?.buttons).toBeUndefined();
  });

  it('a successful run_finished sends nothing', async () => {
    const { ticketId, runId } = await seedNotifiable({
      db,
      stage: 'review',
      runStatus: 'succeeded',
    });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, message: 'The pull request is ready' });

    expect(await notifyOwner({ db, bot })).toBe(0);
    expect(bot.sent).toEqual([]);
  });

  it.each(['pull_request_opened', 'pull_request_updated', 'pull_request_reopened'] as const)(
    '%s sends ready for review with the PR link',
    async (type) => {
      const { ticketId, runId } = await seedNotifiable({
        db,
        stage: 'review',
        runStatus: 'succeeded',
        withPullRequest: true,
      });
      const bot = await start();

      await insertNotifiableEvent({ db, ticketId, runId, type });

      expect(await notifyOwner({ db, bot })).toBe(1);
      expect(bot.sent).toEqual([
        {
          chatId: OWNER.chatId,
          text: [
            `Pull request #5 ${ISSUE_IN_REPO} is ready for review.`,
            `Pull request: ${PULL_REQUEST_LINK}`,
            `Issue: ${ISSUE_LINK}`,
            `Dashboard: ${DASHBOARD_LINK}`,
          ].join('\n'),
        },
      ]);
    },
  );

  it.each([
    ['pull_request_merged', 'was merged'],
    ['pull_request_closed', 'was closed without merging'],
    ['pull_request_conflicted', 'has merge conflicts'],
    ['pull_request_conflicts_cleared', 'no longer has merge conflicts'],
    ['pull_request_checks_failed', 'has failing checks'],
    ['pull_request_checks_passed', 'has passing checks again'],
  ] as const)('%s sends one message', async (type, phrase) => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, type });
    await notifyOwner({ db, bot });

    expect(bot.sent).toHaveLength(1);
    expect(bot.lastReply()?.text.split('\n')[0]).toBe(
      `Pull request #5 ${ISSUE_IN_REPO} ${phrase}.`,
    );
    expect(bot.lastReply()?.buttons).toBeUndefined();
  });

  it('a run without a pull request number still gets a message', async () => {
    const { ticketId, runId } = await seedNotifiable({ db });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, type: 'pull_request_merged' });
    await notifyOwner({ db, bot });

    expect(bot.lastReply()?.text.split('\n')).toEqual([
      `The pull request ${ISSUE_IN_REPO} was merged.`,
      `Issue: ${ISSUE_LINK}`,
      `Dashboard: ${DASHBOARD_LINK}`,
    ]);
  });

  it('SIMULATED follows the event while Try again follows the ticket and its latest run', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, agent: HEADLESS_AGENT_NAME });
    const bot = await start();

    await insertNotifiableEvent({ db, ticketId, runId, simulated: true, message: 'Run failed' });
    await notifyOwner({ db, bot });

    expect(bot.lastReply()?.text).toMatch(/^SIMULATED: /);
    expect(bot.lastReply()?.buttons).toEqual(TRY_AGAIN_BUTTON);
  });
});
