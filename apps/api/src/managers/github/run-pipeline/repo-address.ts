import { GITHUB_URL } from '../../../entities/github-url.ts';
import type { RunContext } from './context.ts';

export const repoSlug = ({ ctx }: { ctx: RunContext }): string =>
  `${ctx.repo.owner}/${ctx.repo.name}`;

export const cloneUrl = ({ ctx }: { ctx: RunContext }): string =>
  `${GITHUB_URL}/${repoSlug({ ctx })}.git`;
