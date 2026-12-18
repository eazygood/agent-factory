import { RepoStatusSchema } from '@agent-factory/contracts';

import type { Repo, RepoCheck } from '../entities/repo.ts';

// The one mapper for the repos table, kept out of repo-repository.ts to hold that file under the
// line limit. Not itself a repository, so the sibling-repository import rule does not apply.
export type RepoRow = {
  id: number;
  // int8 reaches us as a string.
  github_id: number | string;
  owner: string;
  name: string;
  status: string;
  installation_id: number | string | null;
  default_branch: string | null;
  allowed_senders: string[];
  // pg decodes jsonb, so this arrives parsed.
  checks: RepoCheck[];
  // numeric reaches us as a string; the month is a char(7).
  run_cap_usd: number | string | null;
  monthly_budget_usd: number | string | null;
  budget_month: string | null;
  budget_spent_usd: number | string;
  budget_reserved_usd: number | string;
  created_at: Date;
  updated_at: Date;
};

const nullableNumber = ({ value }: { value: number | string | null }): number | null =>
  value === null ? null : Number(value);

export const reverseTransform = ({ row }: { row: RepoRow }): Repo => ({
  id: row.id,
  githubId: Number(row.github_id),
  owner: row.owner,
  name: row.name,
  status: RepoStatusSchema.parse(row.status),
  installationId: nullableNumber({ value: row.installation_id }),
  defaultBranch: row.default_branch,
  allowedSenders: row.allowed_senders,
  checks: row.checks,
  runCapUsd: nullableNumber({ value: row.run_cap_usd }),
  monthlyBudgetUsd: nullableNumber({ value: row.monthly_budget_usd }),
  budgetMonth: row.budget_month,
  budgetSpentUsd: Number(row.budget_spent_usd),
  budgetReservedUsd: Number(row.budget_reserved_usd),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
