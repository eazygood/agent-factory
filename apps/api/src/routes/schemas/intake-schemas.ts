import { INT4_MAX } from '@agent-factory/contracts';
import { z } from 'zod';

import type { IntakeIssue } from '../../entities/intake.ts';
import { AgentNameSchema } from './agent-name-schema.ts';
import { GITHUB_LOGIN_PATTERN, REPO_NAME_PATTERN } from './github-names.ts';
import { withoutNul } from './without-nul.ts';

const TITLE_MAX_LENGTH = 256;
const BODY_MAX_LENGTH = 65_536;
const LABELS_MAX_COUNT = 100;
const LABEL_MAX_LENGTH = 50;

export const IntakeBodySchema = z.object({
  repository: z.object({
    githubId: z.number().int().positive(),
    owner: z.string().regex(GITHUB_LOGIN_PATTERN),
    name: z.string().regex(REPO_NAME_PATTERN),
  }),
  issue: z.object({
    number: z.number().int().positive().max(INT4_MAX),
    title: withoutNul.min(1).max(TITLE_MAX_LENGTH),
    body: withoutNul.max(BODY_MAX_LENGTH).nullable(),
    labels: z.array(withoutNul.min(1).max(LABEL_MAX_LENGTH)).max(LABELS_MAX_COUNT),
  }),
  agent: AgentNameSchema.optional(),
}) satisfies z.ZodType<IntakeIssue>;

export type IntakeBody = z.infer<typeof IntakeBodySchema>;
