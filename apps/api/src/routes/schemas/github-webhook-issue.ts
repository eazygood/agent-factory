import { INT4_MAX } from '@agent-factory/contracts';
import { z } from 'zod';

import {
  ISSUE_BODY_SNAPSHOT_MAX_LENGTH,
  type GithubWebhookOf,
} from '../../entities/github-webhook.ts';
import {
  GITHUB_LOGIN_PATTERN,
  GITHUB_SENDER_PATTERN,
  GithubIdSchema,
  REPO_NAME_PATTERN,
} from './github-names.ts';
import { NUL_CHARACTER } from './without-nul.ts';

const TITLE_MAX_LENGTH = 256;
const LABELS_MAX_COUNT = 100;

// Issue text is written to Postgres, which refuses NUL and lone surrogates. Odd text is cleaned
// and cut, never rejected: GitHub allows more than our columns do.
const removeNul = (value: string) => value.replaceAll(NUL_CHARACTER, '');

// Cutting can split a surrogate pair, so the well-formed pass comes last.
const cutText = ({ value, maxLength }: { value: string; maxLength: number }) =>
  removeNul(value).slice(0, maxLength).toWellFormed();

const IssueSchema = z.object({
  number: GithubIdSchema.max(INT4_MAX),
  title: z.string().transform((value) => cutText({ value, maxLength: TITLE_MAX_LENGTH })),
  body: z
    .string()
    .transform((value) => cutText({ value, maxLength: ISSUE_BODY_SNAPSHOT_MAX_LENGTH }))
    .nullable(),
  labels: z.array(z.object({ name: z.string() })).transform((labels) =>
    labels
      .map(({ name }) => removeNul(name).toWellFormed())
      .filter((name) => name !== '')
      .slice(0, LABELS_MAX_COUNT),
  ),
});

export const IssueLabeledSchema = z
  .object({
    label: z.object({ name: z.string() }),
    sender: z.object({
      login: z
        .string()
        .regex(GITHUB_SENDER_PATTERN)
        .transform((login) => login.toLowerCase()),
    }),
    repository: z.object({
      id: GithubIdSchema,
      name: z.string().regex(REPO_NAME_PATTERN),
      owner: z.object({ login: z.string().regex(GITHUB_LOGIN_PATTERN) }),
    }),
    issue: IssueSchema,
  })
  .transform(({ label, sender, repository, issue }): GithubWebhookOf<'issue_labeled'> => ({
    kind: 'issue_labeled',
    repository: { githubId: repository.id, owner: repository.owner.login, name: repository.name },
    label: label.name,
    sender: sender.login,
    issue,
  })) satisfies z.ZodType<GithubWebhookOf<'issue_labeled'>>;
