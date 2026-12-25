import { CurrencySchema, RepoStatusSchema } from '@agent-factory/contracts';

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
  allowed_hosts: string[];
  // numeric reaches us as a string; the month is a char(7).
  run_cap: number | string | null;
  monthly_budget: number | string | null;
  budget_month: string | null;
  budget_spent: number | string;
  budget_reserved: number | string;
  // char(3), and every code is three letters, so there is no padding to trim.
  currency: string;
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
  allowedHosts: row.allowed_hosts,
  runCap: nullableNumber({ value: row.run_cap }),
  monthlyBudget: nullableNumber({ value: row.monthly_budget }),
  budgetMonth: row.budget_month,
  budgetSpent: Number(row.budget_spent),
  budgetReserved: Number(row.budget_reserved),
  currency: CurrencySchema.parse(row.currency),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});
