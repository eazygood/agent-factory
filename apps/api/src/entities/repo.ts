import type { RepoStatus } from '@agent-factory/contracts';

export type Repo = {
  id: number;
  githubId: number;
  owner: string;
  name: string;
  status: RepoStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type NewRepo = Pick<Repo, 'githubId' | 'owner' | 'name'>;
