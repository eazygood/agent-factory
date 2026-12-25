import { RepoIdSchema } from '@agent-factory/contracts';
import { z } from 'zod';

import { MIN_SESSION_RESERVATION } from '../../entities/budget.ts';
import { isPlainDnsName } from '../../entities/gate-protocol.ts';
import type { RepoConfigPatch } from '../../entities/repo.ts';
import { GITHUB_LOGIN_PATTERN } from './github-names.ts';
import { withoutNul } from './without-nul.ts';

const MAX_LOGINS_PER_LIST = 20;
const MAX_HOSTS_PER_LIST = 20;
const MAX_CHECKS = 10;
const CHECK_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CHECK_COMMAND_MAX_LENGTH = 2000;
const MAX_RUN_CAP = 100;
const MAX_MONTHLY_BUDGET = 1000;
const ONE_CENT = 0.01;

// Logins are stored lowercased, so the pattern is tested first and the transform follows once.
const LoginListSchema = z
  .array(
    z
      .string()
      .regex(GITHUB_LOGIN_PATTERN)
      .transform((login) => login.toLowerCase()),
  )
  .max(MAX_LOGINS_PER_LIST);

const HostListSchema = z
  .array(z.string().refine((name) => isPlainDnsName({ name }), { message: 'Must be a host name' }))
  .max(MAX_HOSTS_PER_LIST);

// JSON.stringify escapes a lone surrogate and jsonb refuses that escape, so it must fail here as
// a 400 rather than as a 500. Refused, not repaired: a repaired command is not the one sent.
const RepoCheckSchema = z.object({
  name: z.string().regex(CHECK_NAME_PATTERN),
  command: withoutNul
    .min(1)
    .max(CHECK_COMMAND_MAX_LENGTH)
    .refine((command) => command.isWellFormed(), { message: 'Must be well-formed Unicode text' }),
});

// The database requires both to be positive, so a range that took zero would turn a request into
// a 500. Null resets to the default, so it is a value here and `undefined` is the absence.
const RunCapSchema = z
  .number()
  .multipleOf(ONE_CENT)
  .min(MIN_SESSION_RESERVATION)
  .max(MAX_RUN_CAP)
  .nullable();
const MonthlyBudgetSchema = z
  .number()
  .multipleOf(ONE_CENT)
  .positive()
  .max(MAX_MONTHLY_BUDGET)
  .nullable();

// The checks column is trusted when it is read, so this schema is the only gate on what it holds.
export const RepoConfigPatchSchema = z
  .object({
    allow: LoginListSchema.optional(),
    disallow: LoginListSchema.optional(),
    checks: z.array(RepoCheckSchema).max(MAX_CHECKS).optional(),
    allowHosts: HostListSchema.optional(),
    disallowHosts: HostListSchema.optional(),
    runCap: RunCapSchema.optional(),
    monthlyBudget: MonthlyBudgetSchema.optional(),
  })
  .refine((patch) => Object.values(patch).some((field) => field !== undefined), {
    message:
      'Provide at least one of allow, disallow, checks, allowHosts, disallowHosts, runCap or monthlyBudget',
  })
  .refine(({ allow = [], disallow = [] }) => !allow.some((login) => disallow.includes(login)), {
    message: 'A login cannot be in both allow and disallow',
  })
  .refine(
    ({ allowHosts = [], disallowHosts = [] }) =>
      !allowHosts.some((host) => disallowHosts.includes(host)),
    { message: 'A host cannot be in both allowHosts and disallowHosts' },
  )
  // `Check <name>: <command>` would be ambiguous with two checks of one name.
  .refine(({ checks = [] }) => new Set(checks.map(({ name }) => name)).size === checks.length, {
    message: 'Check names must be unique',
  }) satisfies z.ZodType<RepoConfigPatch>;

export type RepoConfigBody = z.infer<typeof RepoConfigPatchSchema>;

export const RepoConfigParamsSchema = z.object({
  repoId: z.coerce.number().pipe(RepoIdSchema),
});

export type RepoConfigParams = z.infer<typeof RepoConfigParamsSchema>;
