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
  createdAt: Date;
  updatedAt: Date;
};

export type NewRepo = Pick<Repo, 'githubId' | 'owner' | 'name'>;

// What `PATCH /repos/:repoId/config` may change. Logins arrive lowercased; `checks` replaces the
// stored list, `allow` and `disallow` edit the allowlist.
export type RepoConfigPatch = { allow?: string[]; disallow?: string[]; checks?: RepoCheck[] };
