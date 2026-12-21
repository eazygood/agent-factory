import { FACTORY_LABEL } from '../../entities/github-webhook.ts';
import type { IssueWriteOutcome, TelegramContext } from '../../entities/telegram.ts';
import type { TelegramDraft } from '../../entities/telegram-draft.ts';
import { errorNameOf } from './error-name.ts';

export type CreatedIssueOutcome = IssueWriteOutcome<{ number: number; url: string }>;

type IssuesTokenInput = {
  ctx: TelegramContext;
  draftId: number;
  repo: string;
  installationId: number;
};

// A token that cannot be minted means GitHub wrote nothing, so the draft may be pressed again.
const mintIssuesTokenOrNull = ({
  ctx,
  draftId,
  repo,
  installationId,
}: IssuesTokenInput): Promise<string | null> =>
  ctx.github.mintIssuesToken({ installationId, repo }).catch((error: unknown) => {
    ctx.log.warn({ draftId, errorName: errorNameOf({ error }) }, 'issues token not minted');

    return null;
  });

// createIssue throwing is treated like an unknown answer: the issue may exist, so never retry.
export const writeIssue = async ({
  ctx,
  draft,
  repo,
  installationId,
}: Omit<IssuesTokenInput, 'draftId'> & { draft: TelegramDraft }): Promise<CreatedIssueOutcome> => {
  const token = await mintIssuesTokenOrNull({ ctx, draftId: draft.id, repo, installationId });

  if (token === null) {
    return { outcome: 'refused' };
  }

  try {
    return await ctx.github.createIssue({ token, repo, title: draft.title, body: draft.body });
  } catch (error) {
    ctx.log.warn({ draftId: draft.id, errorName: errorNameOf({ error }) }, 'issue create threw');

    return { outcome: 'unknown' };
  }
};

// addLabel throws, with no request made, for a repo that is not owner/name. That is no proof the
// label is missing, so it counts as unknown like a throw after the request.
export const writeFactoryLabel = async ({
  issueNumber,
  ...tokenInput
}: IssuesTokenInput & { issueNumber: number }): Promise<IssueWriteOutcome<object>> => {
  const { ctx, draftId, repo } = tokenInput;
  const token = await mintIssuesTokenOrNull(tokenInput);

  if (token === null) {
    return { outcome: 'refused' };
  }

  try {
    return await ctx.github.addLabel({ token, repo, number: issueNumber, label: FACTORY_LABEL });
  } catch (error) {
    ctx.log.warn({ draftId, errorName: errorNameOf({ error }) }, 'label add threw');

    return { outcome: 'unknown' };
  }
};
