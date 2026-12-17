import type { RunContext } from './context.ts';

const GITHUB_URL = 'https://github.com';

export const repoSlug = ({ ctx }: { ctx: RunContext }): string =>
  `${ctx.repo.owner}/${ctx.repo.name}`;

export const cloneUrl = ({ ctx }: { ctx: RunContext }): string =>
  `${GITHUB_URL}/${repoSlug({ ctx })}.git`;
