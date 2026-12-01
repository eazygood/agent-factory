import { z } from 'zod';

import { RepoIdSchema } from './ids.ts';
import { RepoStatusSchema } from './workflow.ts';

export const RepoViewSchema = z.object({
  id: RepoIdSchema,
  githubId: z.number().int().positive(),
  owner: z.string(),
  name: z.string(),
  status: RepoStatusSchema,
});

export type RepoView = z.infer<typeof RepoViewSchema>;

export const RepoListSchema = z.object({ repos: z.array(RepoViewSchema) });

export type RepoList = z.infer<typeof RepoListSchema>;
