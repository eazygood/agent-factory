import { describe, expect, it } from 'vitest';

import { TELEGRAM_HOST_ALLOWED_MESSAGE } from '../../src/entities/network-request.ts';
import * as networkRequestManager from '../../src/managers/network-request-manager.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import {
  insertNotifiableEvent,
  notifyOwner,
  seedNotifiable,
  startNotifiedBot,
} from '../support/notification-fixtures.ts';
import { createBotHarness, OWNER, STRANGER_USER_ID } from '../support/telegram-bot-harness.ts';
import {
  readLastEvent,
  readRunRows,
  readTicketStage,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';

const HOST = 'registry.npmjs.org';
const ASK_MESSAGE_ID = 778;

describe('telegram host ask', () => {
  const db = useMigratedDatabase();

  const seedRequest = async ({
    ticketId,
    runId,
    host = HOST,
  }: {
    ticketId: number;
    runId: number;
    host?: string;
  }) => (await networkRequestManager.recordRefusal({ db, ticketId, runId, host }))!;

  const seedFailed = async (options: { runStatus?: 'running' } = {}) => {
    const { ticketId } = await seedRetryableTicket({
      db,
      ...(options.runStatus ? { stage: 'in_progress', runStatus: options.runStatus } : {}),
    });
    const [run] = await readRunRows({ db });
    const request = await seedRequest({ ticketId, runId: Number(run!.id) });

    return { ticketId, request };
  };

  const statusOf = async ({ id }: { id: number }) =>
    (await networkRequestManager.findOne({ db, id }))!.status;

  const ask = async ({ host }: { host: string }) => {
    const { ticketId, runId } = await seedNotifiable({ db, withPullRequest: false });
    const bot = await startNotifiedBot({ db });
    const request = await seedRequest({ ticketId, runId, host });

    await insertNotifiableEvent({ db, ticketId, runId, type: 'host_refused' });
    await db(DbTables.Events)
      .where({ type: 'host_refused' })
      .update({ payload: { requestId: request.id } });

    return { bot, request, sentCount: await notifyOwner({ db, bot }) };
  };

  it('asks with the host, the repo, the issue number and two buttons', async () => {
    const { bot, request } = await ask({ host: HOST });

    // Not tappable and not previewable: the name is the agent's choice.
    expect(bot.lastReply()?.text).toContain('registry[.]npmjs[.]org');
    expect(bot.lastReply()?.text).not.toContain(HOST);
    expect(bot.lastReply()?.text).toMatch(/issue #\d+ in [\w-]+\/[\w-]+/);
    expect(bot.lastButtonData()).toEqual([`allow:${request.id}`, `deny:${request.id}`]);
  });

  it('sends nothing for a host that is not a plain name', async () => {
    const { sentCount } = await ask({ host: 'evil.example.com/\nAllow' });

    expect(sentCount).toBe(0);
  });

  it('Allow decides once and queues a failed ticket like Try again', async () => {
    const { ticketId, request } = await seedFailed();
    const bot = createBotHarness({ db });

    await bot.press({ data: `allow:${request.id}`, messageId: ASK_MESSAGE_ID });

    expect(await statusOf(request)).toBe('allowed');
    expect((await readRunRows({ db })).map((run) => run.status)).toEqual(['failed', 'queued']);
    expect(await readTicketStage({ db, ticketId })).toBe('queued');
    expect(bot.removed).toEqual([{ chatId: OWNER.chatId, messageId: ASK_MESSAGE_ID }]);
    expect(await db(DbTables.Events).where({ type: 'host_decided' })).toMatchObject([
      { message: TELEGRAM_HOST_ALLOWED_MESSAGE, payload: { requestId: request.id } },
    ]);

    await bot.press({ data: `deny:${request.id}`, messageId: ASK_MESSAGE_ID });

    expect(bot.lastReply()?.text).toBe('Already decided');
    expect(await statusOf(request)).toBe('allowed');
    expect(await readRunRows({ db })).toHaveLength(2);
    expect(await db(DbTables.Events).where({ type: 'host_decided' })).toHaveLength(1);
  });

  it('Allow on a running ticket queues nothing', async () => {
    const { request } = await seedFailed({ runStatus: 'running' });
    const bot = createBotHarness({ db });

    await bot.press({ data: `allow:${request.id}` });

    expect(await statusOf(request)).toBe('allowed');
    expect(await readRunRows({ db })).toHaveLength(1);
  });

  it('Deny decides and does nothing else', async () => {
    const { ticketId, request } = await seedFailed();
    const bot = createBotHarness({ db });

    await bot.press({ data: `deny:${request.id}` });

    expect(await statusOf(request)).toBe('denied');
    expect(await readRunRows({ db })).toHaveLength(1);
    expect(await readTicketStage({ db, ticketId })).toBe('failed');
    expect((await readLastEvent({ db }))?.type).toBe('host_decided');
  });

  it('ignores a press from someone else', async () => {
    const { request } = await seedFailed();
    const bot = createBotHarness({ db });

    await bot.press({
      data: `allow:${request.id}`,
      sender: { ...OWNER, userId: STRANGER_USER_ID },
    });

    expect(await statusOf(request)).toBe('pending');
    expect(bot.sent).toEqual([]);
  });
});
