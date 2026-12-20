import type { Currency, RepoStatus } from '@agent-factory/contracts';

export type RepoCheck = { name: string; command: string };

export type Repo = {
  id: number;
  githubId: number;
  owner: string;
  name: string;
  status: RepoStatus;
  installationId: number | null;
  defaultBranch: string | null;
  allowedSenders: string[];
  checks: RepoCheck[];
  // Null means the default in entities/budget.ts, so a repo that never set one follows it.
  runCap: number | null;
  monthlyBudget: number | null;
  // `YYYY-MM` in UTC, the month the two counters belong to; null until the first reservation.
  budgetMonth: string | null;
  budgetSpent: number;
  budgetReserved: number;
  // Of the cap, the budget and its counters; every run of the repo is stamped with it.
  currency: Currency;
  createdAt: Date;
  updatedAt: Date;
};

export type NewRepo = Pick<Repo, 'githubId' | 'owner' | 'name'>;

// What `PATCH /repos/:repoId/config` may change. Logins arrive lowercased; `checks` replaces the
// stored list, `allow` and `disallow` edit the allowlist. A budget field set to null goes back to
// the default; one that is absent is left as it is.
export type RepoConfigPatch = {
  allow?: string[];
  disallow?: string[];
  checks?: RepoCheck[];
  runCap?: number | null;
  monthlyBudget?: number | null;
};
