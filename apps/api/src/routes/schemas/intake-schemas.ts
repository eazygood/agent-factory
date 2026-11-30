import { z } from 'zod';

import type { IntakeIssue } from '../../entities/intake.ts';

const OWNER_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const REPO_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const TITLE_MAX_LENGTH = 256;
const BODY_MAX_LENGTH = 65_536;
const LABELS_MAX_COUNT = 100;
const LABEL_MAX_LENGTH = 50;

export const IntakeBodySchema = z.object({
  repository: z.object({
    githubId: z.number().int().positive(),
    owner: z.string().regex(OWNER_PATTERN),
    name: z.string().regex(REPO_NAME_PATTERN),
  }),
  issue: z.object({
    number: z.number().int().positive(),
    title: z.string().min(1).max(TITLE_MAX_LENGTH),
    body: z.string().max(BODY_MAX_LENGTH).nullable(),
    labels: z.array(z.string().min(1).max(LABEL_MAX_LENGTH)).max(LABELS_MAX_COUNT),
  }),
}) satisfies z.ZodType<IntakeIssue>;

export type IntakeBody = z.infer<typeof IntakeBodySchema>;
