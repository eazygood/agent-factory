import { z } from 'zod';

import type { GithubWebhook } from '../../entities/github-webhook.ts';
import { InvalidWebhookPayloadError } from '../../errors/errors.ts';
import {
  InstallationCreatedSchema,
  InstallationDeletedSchema,
  RepositoriesAddedSchema,
  RepositoriesRemovedSchema,
} from './github-webhook-installation.ts';
import {
  IssueClosedSchema,
  IssueLabeledSchema,
  IssueReopenedSchema,
} from './github-webhook-issue.ts';
import { PullRequestClosedSchema } from './github-webhook-pull-request.ts';
import { PullRequestReviewSubmittedSchema } from './github-webhook-review.ts';
import { withoutNul } from './without-nul.ts';

const EVENT_PATTERN = /^[a-z_]{1,40}$/;
const DELIVERY_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const ACTION_MAX_LENGTH = 40;
const PING_EVENT = 'ping';

// Loose, so the other headers survive validation.
export const GithubWebhookHeadersSchema = z.looseObject({
  'x-github-event': z.string().regex(EVENT_PATTERN),
  'x-github-delivery': z.string().regex(DELIVERY_ID_PATTERN),
});

export type GithubWebhookHeaders = z.infer<typeof GithubWebhookHeadersSchema>;

const ActionSchema = z.object({ action: withoutNul.max(ACTION_MAX_LENGTH).nullish() });

// A Map, so an event named like an inherited property is never a handler.
const SCHEMAS_BY_EVENT_ACTION = new Map<string, z.ZodType<GithubWebhook>>([
  ['installation.created', InstallationCreatedSchema],
  ['installation.deleted', InstallationDeletedSchema],
  ['installation_repositories.added', RepositoriesAddedSchema],
  ['installation_repositories.removed', RepositoriesRemovedSchema],
  ['issues.labeled', IssueLabeledSchema],
  ['issues.closed', IssueClosedSchema],
  ['issues.reopened', IssueReopenedSchema],
  ['pull_request.closed', PullRequestClosedSchema],
  ['pull_request_review.submitted', PullRequestReviewSubmittedSchema],
]);

const readJson = ({ rawBody }: { rawBody: Buffer }): unknown => {
  try {
    return JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new InvalidWebhookPayloadError({ message: 'Webhook body is not valid JSON' });
  }
};

// Only schema-defined paths reach the message, never payload text.
const invalidPayload = ({ error }: { error: z.ZodError }) => {
  const path = error.issues[0]?.path.map(String).join('.');
  return new InvalidWebhookPayloadError({
    message: `Webhook payload is invalid at ${path || 'the top level'}`,
  });
};

export const parseGithubWebhook = ({
  event,
  rawBody,
}: {
  event: string;
  rawBody: Buffer;
}): { action: string | null; webhook: GithubWebhook } => {
  const payload = readJson({ rawBody });
  const envelope = ActionSchema.safeParse(payload);
  if (!envelope.success) {
    throw invalidPayload({ error: envelope.error });
  }

  const action = envelope.data.action ?? null;
  if (event === PING_EVENT) {
    return { action, webhook: { kind: 'ping' } };
  }

  const schema = SCHEMAS_BY_EVENT_ACTION.get(`${event}.${action}`);
  if (!schema) {
    return { action, webhook: { kind: 'ignored' } };
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw invalidPayload({ error: parsed.error });
  }
  return { action, webhook: parsed.data };
};
