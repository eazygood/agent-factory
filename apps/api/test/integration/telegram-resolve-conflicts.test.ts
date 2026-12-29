import { describe, expect, it } from 'vitest';

import { HEADLESS_AGENT_NAME, SIMULATED_AGENT_NAME } from '../../src/entities/coding-agent.ts';
import type { ConflictRunRefusal } from '../../src/entities/conflict-run.ts';
import { CONFLICT_RUN_EVENT_BY_SOURCE } from '../../src/entities/conflict-run.ts';
import { BUTTON_LABELS, CONFLICT_REFUSAL_REPLIES } from '../../src/entities/telegram-messages.ts';
import { MAX_RUNS_PER_REPO_PER_DAY } from '../../src/managers/github/trigger-manager.ts';
import { repoManager, runManager } from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { createBotHarness, OWNER } from '../support/telegram-bot-harness.ts';
import {
  readLastEvent,
  readRunRows,
  seedRetryableTicket,
} from '../support/ticket-retry-fixtures.ts';
import {
  insertNotifiableEvent,
  notifyOwner,
  startNotifiedBot,
} from '../support/notification-fixtures.ts';

const MESSAGE_ID = 778;
const CONFIG_INSTALLATION_ID = 8001;
const ORIGINAL_AND_NEW_RUNS = 2;

describe('telegram Resolve conflicts', () => {
  const db = useMigratedDatabase();

  const seedConflicted = async () => {
    const seeded = await seedRetryableTicket({ db, stage: 'review', runStatus: 'succeeded' });

    await db(DbTables.Tickets).where({ id: seeded.ticketId }).update({ has_merge_conflicts: true });

    return seeded;
  };

  const press = ({
    bot,
    ticketId,
  }: {
    bot: ReturnType<typeof createBotHarness>;
    ticketId: number;
  }) => bot.press({ data: `resolve:${ticketId}`, messageId: MESSAGE_ID });

  const notify = async ({ ticketId }: { ticketId: number }) => {
    const bot = await startNotifiedBot({ db });
    const [run] = await readRunRows({ db });

    await insertNotifiableEvent({
      db,
      ticketId,
      runId: Number(run?.id),
      type: 'pull_request_conflicted',
    });
    await notifyOwner({ db, bot });

    return bot;
  };

  it('a conflict message carries the button while the conflict can be resolved', async () => {
    const { ticketId } = await seedConflicted();
    const bot = await notify({ ticketId });

    expect(bot.lastReply()?.buttons).toEqual([
      [{ text: BUTTON_LABELS.resolveConflicts, data: `resolve:${ticketId}` }],
    ]);
  });

  it('no button once the conflict can no longer be resolved', async () => {
    const { ticketId } = await seedConflicted();

    await db(DbTables.Tickets).where({ id: ticketId }).update({ has_merge_conflicts: false });

    const bot = await notify({ ticketId });

    expect(bot.sent).toHaveLength(1);
    expect(bot.lastReply()?.buttons).toBeUndefined();
  });

  it('a press queues one run with actor telegram and removes the button', async () => {
    const { ticketId } = await seedConflicted();
    const bot = createBotHarness({ db });

    await press({ bot, ticketId });

    const runs = await readRunRows({ db });

    expect(runs).toHaveLength(ORIGINAL_AND_NEW_RUNS);
    expect(runs.at(-1)).toMatchObject({ status: 'queued', resolves_conflicts: true });
    expect(bot.removed).toEqual([{ chatId: OWNER.chatId, messageId: MESSAGE_ID }]);
    expect(bot.lastReply()?.text).toBe('Queued: the agent will resolve the merge conflicts.');
    expect(await readLastEvent({ db })).toMatchObject({
      type: 'run_queued',
      ...CONFLICT_RUN_EVENT_BY_SOURCE.telegram,
    });
  });

  it('a second press queues nothing more and keeps its own reply', async () => {
    const { ticketId } = await seedConflicted();
    const bot = createBotHarness({ db });

    await press({ bot, ticketId });
    await press({ bot, ticketId });

    expect(await readRunRows({ db })).toHaveLength(ORIGINAL_AND_NEW_RUNS);
    expect(bot.lastReply()?.text).toBe(CONFLICT_REFUSAL_REPLIES.run_active);
  });

  const refusals: [ConflictRunRefusal, (input: { ticketId: number }) => Promise<unknown>][] = [
    [
      'no_conflict',
      ({ ticketId }) =>
        db(DbTables.Runs).where({ ticket_id: ticketId }).update({ agent: SIMULATED_AGENT_NAME }),
    ],
    [
      'repo_disconnected',
      () =>
        repoManager.updateManyStatus({
          db,
          installationId: CONFIG_INSTALLATION_ID,
          githubIds: null,
          status: 'disconnected',
        }),
    ],
    [
      'daily_limit',
      ({ ticketId }) =>
        db(DbTables.Runs).insert(
          Array.from({ length: MAX_RUNS_PER_REPO_PER_DAY }, () => ({
            ticket_id: ticketId,
            status: 'succeeded',
            agent: HEADLESS_AGENT_NAME,
          })),
        ),
    ],
    [
      'run_active',
      ({ ticketId }) => runManager.createOne({ db, ticketId, agent: HEADLESS_AGENT_NAME }),
    ],
  ];

  it.each(refusals)(
    'a refusal of %s gets its fixed reply and keeps the button',
    async (refusal, arrange) => {
      const { ticketId } = await seedConflicted();
      const bot = createBotHarness({ db });

      await arrange({ ticketId });

      const runsBefore = await readRunRows({ db });

      await press({ bot, ticketId });

      expect(bot.lastReply()).toEqual({
        chatId: OWNER.chatId,
        text: CONFLICT_REFUSAL_REPLIES[refusal],
      });
      expect(await readRunRows({ db })).toHaveLength(runsBefore.length);
      expect(bot.removed).toEqual([]);
    },
  );
});
