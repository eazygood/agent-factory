import { z } from 'zod';

import { RepoIdSchema } from './ids.ts';
import { RepoStatusSchema } from './workflow.ts';

// This month's money, in US dollars. A repo that set no budget of its own shows the default, so
// the dashboard never re-derives either the default or when a month is used up.
export const RepoBudgetSchema = z.object({
  monthlyBudgetUsd: z.number().positive(),
  spentUsd: z.number().nonnegative(),
  reservedUsd: z.number().nonnegative(),
  // Less than a session needs is left, so a new run would be refused until the month turns.
  usedUp: z.boolean(),
});

export type RepoBudget = z.infer<typeof RepoBudgetSchema>;

export const RepoViewSchema = z.object({
  id: RepoIdSchema,
  githubId: z.number().int().positive(),
  owner: z.string(),
  name: z.string(),
  status: RepoStatusSchema,
  budget: RepoBudgetSchema,
});

export type RepoView = z.infer<typeof RepoViewSchema>;

export const RepoListSchema = z.object({ repos: z.array(RepoViewSchema) });

export type RepoList = z.infer<typeof RepoListSchema>;
