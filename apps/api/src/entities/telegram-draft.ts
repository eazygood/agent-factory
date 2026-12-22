import { z } from 'zod';

// pending: shown to the owner, waiting for a choice. creating: one press has claimed it and is
// calling GitHub. created: the issue exists. cancelled: the owner turned it down.
export const TelegramDraftStatusSchema = z.enum(['pending', 'creating', 'created', 'cancelled']);

export type TelegramDraftStatus = z.infer<typeof TelegramDraftStatusSchema>;

export type TelegramDraft = {
  id: number;
  repoId: number;
  title: string;
  body: string;
  status: TelegramDraftStatus;
  issueNumber: number | null;
  buildStartedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewTelegramDraft = Pick<TelegramDraft, 'repoId' | 'title' | 'body'>;
