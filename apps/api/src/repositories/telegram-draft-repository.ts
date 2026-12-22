import type { DbExecutor } from '../adapters/postgres-adapter.ts';
import { TelegramDraftStatusSchema } from '../entities/telegram-draft.ts';
import type {
  NewTelegramDraft,
  TelegramDraft,
  TelegramDraftStatus,
} from '../entities/telegram-draft.ts';
import { DbTables } from './db-tables.ts';

type DraftRow = {
  id: number;
  repo_id: number;
  title: string;
  body: string;
  status: string;
  issue_number: number | null;
  build_started_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

const PENDING_STATUS: TelegramDraftStatus = 'pending';
const CREATED_STATUS: TelegramDraftStatus = 'created';
const OLDER_THAN_DAYS_SQL = 'now() - make_interval(days => ?)';

const reverseTransform = ({ row }: { row: DraftRow }): TelegramDraft => ({
  id: row.id,
  repoId: row.repo_id,
  title: row.title,
  body: row.body,
  status: TelegramDraftStatusSchema.parse(row.status),
  issueNumber: row.issue_number,
  buildStartedAt: row.build_started_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const createOne = async ({
  db,
  draft,
}: {
  db: DbExecutor;
  draft: NewTelegramDraft;
}): Promise<TelegramDraft> => {
  const [row] = await db(DbTables.TelegramDrafts)
    .insert({
      repo_id: draft.repoId,
      title: draft.title,
      body: draft.body,
      status: PENDING_STATUS,
    })
    .returning<DraftRow[]>('*');

  return reverseTransform({ row: row! });
};

export const findOne = async ({
  db,
  draftId,
}: {
  db: DbExecutor;
  draftId: number;
}): Promise<TelegramDraft | null> => {
  const row = await db<DraftRow>(DbTables.TelegramDrafts).where({ id: draftId }).first();

  return row ? reverseTransform({ row }) : null;
};

// One conditional UPDATE: of several presses racing for the same move, exactly one gets the draft
// back and the rest get null.
export const updateOneStatus = async ({
  db,
  draftId,
  from,
  to,
  issueNumber,
}: {
  db: DbExecutor;
  draftId: number;
  from: TelegramDraftStatus;
  to: TelegramDraftStatus;
  issueNumber?: number;
}): Promise<TelegramDraft | null> => {
  const [row] = await db(DbTables.TelegramDrafts)
    .where({ id: draftId, status: from })
    .update({
      status: to,
      ...(issueNumber !== undefined && { issue_number: issueNumber }),
      updated_at: db.fn.now(),
    })
    .returning<DraftRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

// Marking needs a created draft that never started a build; clearing needs one that did. Either
// way a draft already in the wanted state comes back null.
export const updateOneBuildStarted = async ({
  db,
  draftId,
  started,
}: {
  db: DbExecutor;
  draftId: number;
  started: boolean;
}): Promise<TelegramDraft | null> => {
  const query = db(DbTables.TelegramDrafts).where({ id: draftId });
  const guarded = started
    ? query.where({ status: CREATED_STATUS }).whereNull('build_started_at')
    : query.whereNotNull('build_started_at');
  const [row] = await guarded
    .update({ build_started_at: started ? db.fn.now() : null, updated_at: db.fn.now() })
    .returning<DraftRow[]>('*');

  return row ? reverseTransform({ row }) : null;
};

export const deleteManyOlderThan = ({
  db,
  days,
}: {
  db: DbExecutor;
  days: number;
}): Promise<number> =>
  db(DbTables.TelegramDrafts)
    .where('created_at', '<', db.raw(OLDER_THAN_DAYS_SQL, [days]))
    .delete();
