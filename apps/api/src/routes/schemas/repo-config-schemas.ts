import { RepoIdSchema } from '@agent-factory/contracts';
import { z } from 'zod';

import type { RepoConfigPatch } from '../../entities/repo.ts';
import { GITHUB_LOGIN_PATTERN } from './github-names.ts';
import { withoutNul } from './without-nul.ts';

const MAX_LOGINS_PER_LIST = 20;
const MAX_CHECKS = 10;
const CHECK_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CHECK_COMMAND_MAX_LENGTH = 2000;

// Logins are stored lowercased, so the pattern is tested first and the transform follows once.
const LoginListSchema = z
  .array(
    z
      .string()
      .regex(GITHUB_LOGIN_PATTERN)
      .transform((login) => login.toLowerCase()),
  )
  .max(MAX_LOGINS_PER_LIST);

// JSON.stringify escapes a lone surrogate and jsonb refuses that escape, so it must fail here as
// a 400 rather than as a 500. Refused, not repaired: a repaired command is not the one sent.
const RepoCheckSchema = z.object({
  name: z.string().regex(CHECK_NAME_PATTERN),
  command: withoutNul
    .min(1)
    .max(CHECK_COMMAND_MAX_LENGTH)
    .refine((command) => command.isWellFormed(), { message: 'Must be well-formed Unicode text' }),
});

// The checks column is trusted when it is read, so this schema is the only gate on what it holds.
export const RepoConfigPatchSchema = z
  .object({
    allow: LoginListSchema.optional(),
    disallow: LoginListSchema.optional(),
    checks: z.array(RepoCheckSchema).max(MAX_CHECKS).optional(),
  })
  .refine(
    ({ allow, disallow, checks }) =>
      allow !== undefined || disallow !== undefined || checks !== undefined,
    { message: 'Provide at least one of allow, disallow or checks' },
  )
  .refine(({ allow = [], disallow = [] }) => !allow.some((login) => disallow.includes(login)), {
    message: 'A login cannot be in both allow and disallow',
  })
  // `Check <name>: <command>` would be ambiguous with two checks of one name.
  .refine(({ checks = [] }) => new Set(checks.map(({ name }) => name)).size === checks.length, {
    message: 'Check names must be unique',
  }) satisfies z.ZodType<RepoConfigPatch>;

export type RepoConfigBody = z.infer<typeof RepoConfigPatchSchema>;

export const RepoConfigParamsSchema = z.object({
  repoId: z.coerce.number().pipe(RepoIdSchema),
});

export type RepoConfigParams = z.infer<typeof RepoConfigParamsSchema>;
