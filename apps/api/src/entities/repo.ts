import type { RepoStatus } from '@agent-factory/contracts';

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
  runCapUsd: number | null;
  monthlyBudgetUsd: number | null;
  // `YYYY-MM` in UTC, the month the two counters belong to; null until the first reservation.
  budgetMonth: string | null;
  budgetSpentUsd: number;
  budgetReservedUsd: number;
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
  runCapUsd?: number | null;
  monthlyBudgetUsd?: number | null;
};
