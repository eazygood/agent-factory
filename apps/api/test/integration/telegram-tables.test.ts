import { describe, expect, it } from 'vitest';

import {
  telegramDraftManager,
  telegramStateManager,
  telegramUpdateManager,
} from '../../src/managers/index.ts';
import { DbTables } from '../../src/repositories/db-tables.ts';
import { countRows } from '../support/db-reads.ts';
import { useMigratedDatabase } from '../support/integration-db.ts';
import { daysAgo, insertDraftRow, insertRepoId } from '../support/telegram-table-fixtures.ts';

// Past the 32-bit range, which is where a bigint column differs from an integer one.
const UPDATE_ID_PAST_INT32 = 5_000_000_000;
const EVENT_ID_PAST_INT32 = 9_000_000_000;
const RETENTION_DAYS = 7;
const OLDER_THAN_RETENTION_DAYS = 8;
const WITHIN_RETENTION_DAYS = 6;
const ISSUE_NUMBER = 42;

describe('telegram tables', () => {
  const db = useMigratedDatabase();

  const newDraft = async () => {
    const repoId = await insertRepoId({ db });

    return telegramDraftManager.createOne({
      db,
      draft: { repoId, title: 'Add a retry', body: 'It should retry twice.' },
    });
  };

  const moveDraft = ({
    draftId,
    from,
    to,
    issueNumber,
  }: {
    draftId: number;
    from: 'pending' | 'creating';
    to: 'creating' | 'created' | 'cancelled';
    issueNumber?: number;
  }) => telegramDraftManager.updateOneStatus({ db, draftId, from, to, issueNumber });

  it('a repeated update id is not handled twice', async () => {
    const handle = () => telegramUpdateManager.createOne({ db, updateId: UPDATE_ID_PAST_INT32 });

    expect(await handle()).toBe(true);
    expect(await handle()).toBe(false);
    expect(await countRows({ db, table: DbTables.TelegramUpdates })).toBe(1);
  });

  it('stores a draft as pending, with no issue and no build', async () => {
    const draft = await newDraft();

    expect(draft).toMatchObject({
      title: 'Add a retry',
      body: 'It should retry twice.',
      status: 'pending',
      issueNumber: null,
      buildStartedAt: null,
    });
    expect(await telegramDraftManager.findOne({ db, draftId: draft.id })).toEqual(draft);
    expect(await telegramDraftManager.findOne({ db, draftId: draft.id + 1 })).toBeNull();
  });

  it('two concurrent creating claims let exactly one win', async () => {
    const { id: draftId } = await newDraft();

    const claims = await Promise.all([
      moveDraft({ draftId, from: 'pending', to: 'creating' }),
      moveDraft({ draftId, from: 'pending', to: 'creating' }),
    ]);

    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
    expect(claims.filter((claim) => claim === null)).toHaveLength(1);
    expect(await telegramDraftManager.findOne({ db, draftId })).toMatchObject({
      status: 'creating',
    });
  });

  it('a cancelled draft cannot move to creating', async () => {
    const { id: draftId } = await newDraft();

    await moveDraft({ draftId, from: 'pending', to: 'cancelled' });

    expect(await moveDraft({ draftId, from: 'pending', to: 'creating' })).toBeNull();
    expect(await telegramDraftManager.findOne({ db, draftId })).toMatchObject({
      status: 'cancelled',
    });
  });

  it('keeps the issue number it is given and leaves it alone otherwise', async () => {
    const { id: draftId } = await newDraft();

    const creating = await moveDraft({ draftId, from: 'pending', to: 'creating' });
    const created = await moveDraft({
      draftId,
      from: 'creating',
      to: 'created',
      issueNumber: ISSUE_NUMBER,
    });

    expect(creating).toMatchObject({ status: 'creating', issueNumber: null });
    expect(created).toMatchObject({ status: 'created', issueNumber: ISSUE_NUMBER });
  });

  it('build start is marked once and can be cleared', async () => {
    const { id: draftId } = await newDraft();
    const setBuildStarted = ({ started }: { started: boolean }) =>
      telegramDraftManager.updateOneBuildStarted({ db, draftId, started });

    expect(await setBuildStarted({ started: true })).toBeNull();

    await moveDraft({ draftId, from: 'pending', to: 'creating' });
    await moveDraft({ draftId, from: 'creating', to: 'created' });

    expect((await setBuildStarted({ started: true }))?.buildStartedAt).toBeInstanceOf(Date);
    expect(await setBuildStarted({ started: true })).toBeNull();
    expect((await setBuildStarted({ started: false }))?.buildStartedAt).toBeNull();
    expect(await setBuildStarted({ started: false })).toBeNull();
    expect((await setBuildStarted({ started: true }))?.buildStartedAt).toBeInstanceOf(Date);
  });

  it('retention removes only rows older than 7 days', async () => {
    const repoId = await insertRepoId({ db });
    const recentUpdateId = 2;
    const recentDraftId = await insertDraftRow({
      db,
      repoId,
      createdAt: daysAgo({ days: WITHIN_RETENTION_DAYS }),
    });

    await insertDraftRow({ db, repoId, createdAt: daysAgo({ days: OLDER_THAN_RETENTION_DAYS }) });
    await db(DbTables.TelegramUpdates).insert([
      { update_id: 1, received_at: daysAgo({ days: OLDER_THAN_RETENTION_DAYS }) },
      { update_id: recentUpdateId, received_at: daysAgo({ days: WITHIN_RETENTION_DAYS }) },
    ]);

    expect(await telegramUpdateManager.deleteManyOlderThan({ db, days: RETENTION_DAYS })).toBe(1);
    expect(await telegramDraftManager.deleteManyOlderThan({ db, days: RETENTION_DAYS })).toBe(1);

    expect(await db(DbTables.TelegramUpdates).pluck('update_id')).toEqual([String(recentUpdateId)]);
    expect(await db(DbTables.TelegramDrafts).pluck('id')).toEqual([recentDraftId]);
  });

  it('state has one row and keeps fields the patch leaves out', async () => {
    const repoId = await insertRepoId({ db });

    expect(await telegramStateManager.findOne({ db })).toEqual({
      selectedRepoId: null,
      notifiedEventId: null,
    });

    await telegramStateManager.updateOne({ db, patch: { selectedRepoId: repoId } });
    await telegramStateManager.updateOne({ db, patch: { notifiedEventId: EVENT_ID_PAST_INT32 } });

    expect(await telegramStateManager.findOne({ db })).toEqual({
      selectedRepoId: repoId,
      notifiedEventId: EVENT_ID_PAST_INT32,
    });
    expect(await countRows({ db, table: DbTables.TelegramState })).toBe(1);
  });
});
