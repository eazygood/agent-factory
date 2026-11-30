export type Repo = {
  id: number;
  githubId: number;
  owner: string;
  name: string;
  status: 'connected';
  createdAt: Date;
  updatedAt: Date;
};

export type NewRepo = Pick<Repo, 'githubId' | 'owner' | 'name'>;
