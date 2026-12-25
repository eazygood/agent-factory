import { describe, expect, it } from 'vitest';

import { RUN_FAILURES } from '../../src/entities/run-failures.ts';
import { NOTIFIED_EVENT_TYPES } from '../../src/entities/telegram-notification-messages.ts';
import { telegramManager, ticketManager } from '../../src/managers/index.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  insertNotifiableEvent,
  ISSUE_LINK,
  notifyOwner,
  seedNotifiable,
  startNotifiedBot,
} from '../support/notification-fixtures.ts';
import { OWNER } from '../support/telegram-bot-harness.ts';

const TICKET_TITLE_MARKER = 'TITLE-MARKER-4f2a-do-not-send';
const TICKET_BODY_MARKER = 'BODY-MARKER-9c1d-do-not-send';

describe('what a telegram notification may contain', () => {
  const db = useMigratedDatabase();

  it('without a dashboard address the message has no dashboard link', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = await startNotifiedBot({ db });

    await insertNotifiableEvent({ db, ticketId, runId, type: 'pull_request_merged' });
    await telegramManager.notificationManager.notifyNewEvents({
      db,
      ctx: { ...bot.ctx, dashboardUrl: null },
      chatId: OWNER.chatId,
    });

    expect(bot.lastReply()?.text).not.toContain('Dashboard');
    expect(bot.lastReply()?.text).toContain(ISSUE_LINK);
  });

  it('no message contains the ticket title or body', async () => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: true });
    const bot = await startNotifiedBot({ db });

    await ticketManager.updateOne({
      db,
      ticketId,
      snapshot: { title: TICKET_TITLE_MARKER, body: TICKET_BODY_MARKER },
    });

    // A host ask needs a stored request; telegram-host-ask covers its content.
    const types = NOTIFIED_EVENT_TYPES.filter((type) => type !== 'host_refused');

    for (const type of types) {
      await insertNotifiableEvent({ db, ticketId, runId, type, message: RUN_FAILURES.agentError });
    }

    expect(await notifyOwner({ db, bot })).toBe(types.length);

    const everything = JSON.stringify(bot.sent);

    expect(everything).not.toContain(TICKET_TITLE_MARKER);
    expect(everything).not.toContain(TICKET_BODY_MARKER);
  });
});
