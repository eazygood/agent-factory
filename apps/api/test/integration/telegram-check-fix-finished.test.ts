import { describe, expect, it } from 'vitest';

import { NOTHING_CHANGED_MESSAGE } from '../../src/entities/check-fix.ts';
import { TELEGRAM_MESSAGE_MAX_LENGTH } from '../../src/entities/telegram.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { readRunRows, seedRetryableTicket } from '../support/ticket-retry-fixtures.ts';
import {
  insertNotifiableEvent,
  notifyOwner,
  startNotifiedBot,
} from '../support/notification-fixtures.ts';

const LONG_EXPLANATION_LENGTH = 10_000;

describe('telegram check fix explanation', () => {
  const db = useMigratedDatabase();

  const finish = async ({ findings, message }: { findings: string | null; message: string }) => {
    const { ticketId } = await seedRetryableTicket({
      db,
      stage: 'review',
      runStatus: 'succeeded',
    });

    await db(DbTables.Runs)
      .where({ ticket_id: ticketId })
      .update({ fixes_checks: true, check_findings: findings });

    const bot = await startNotifiedBot({ db });
    const [run] = await readRunRows({ db });

    await insertNotifiableEvent({ db, ticketId, runId: Number(run?.id), message });
    await notifyOwner({ db, bot });

    return bot.lastReply();
  };

  it('says a fix was pushed and carries the explanation in full', async () => {
    const reply = await finish({ findings: 'The <b>lint</b> rule was wrong.', message: 'Done' });

    expect(reply?.text).toContain('A fix was pushed to the pull request.');
    expect(reply?.text).toContain('The <b>lint</b> rule was wrong.');
    expect(reply?.buttons).toBeUndefined();
  });

  it('says nothing was pushed for a run that changed nothing', async () => {
    const reply = await finish({ findings: 'Flaky test.', message: NOTHING_CHANGED_MESSAGE });

    expect(reply?.text).toContain('Nothing was pushed.');
    expect(reply?.text).toContain('Flaky test.');
  });

  it('cuts a very long explanation to the message limit', async () => {
    const reply = await finish({
      findings: 'x'.repeat(LONG_EXPLANATION_LENGTH),
      message: 'Done',
    });

    expect([...(reply?.text ?? '')].length).toBeLessThanOrEqual(TELEGRAM_MESSAGE_MAX_LENGTH);
    expect(reply?.text).toContain('[cut]');
    expect(reply?.text).toContain('Issue: https://github.com/');
  });
});
