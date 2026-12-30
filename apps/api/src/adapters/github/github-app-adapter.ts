import { z } from 'zod';

import type { CallLimits, GithubPort } from '../../entities/run-ports.ts';
import { createAppJwt } from './github-app-jwt.ts';
import { createCheckFixCalls } from './github-check-fix.ts';
import { createChecksCalls } from './github-checks.ts';
import { createConversationCalls } from './github-conversation.ts';
import { createPullRequestCalls } from './github-pull-requests.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import { createGithubRequester } from './github-request.ts';
import type { GithubFetch } from './github-request.ts';

export type { GithubFetch } from './github-request.ts';

const BOT_SUFFIX = '[bot]';
const NOREPLY_DOMAIN = 'users.noreply.github.com';
const INSTALLATION_PERMISSIONS = {
  contents: 'write',
  pull_requests: 'write',
  issues: 'read',
  checks: 'read',
  actions: 'read',
};
const MILLISECONDS_PER_SECOND = 1000;

const AppSchema = z.object({ slug: z.string().min(1) });
const UserSchema = z.object({ id: z.number().int() });
const InstallationTokenSchema = z.object({ token: z.string().min(1) });
const RepositorySchema = z.object({ default_branch: z.string().min(1) });
// The issues endpoint also answers for a pull request's number; only its `pull_request` key tells.
const IssueSchema = z.object({
  title: z.string(),
  body: z.string().nullable(),
  state: z.enum(['open', 'closed']),
  pull_request: z.never().optional(),
});

export type GithubBotIdentity = { name: string; email: string };

export type GithubApp = GithubPort;

const defaultNowSeconds = (): number => Math.floor(Date.now() / MILLISECONDS_PER_SECOND);

export const createGithubApp = ({
  appId,
  privateKeyPem,
  fetch,
  nowSeconds = defaultNowSeconds,
}: {
  appId: string;
  privateKeyPem: string;
  fetch: GithubFetch;
  nowSeconds?: () => number;
}): GithubApp => {
  const requester = createGithubRequester({ fetch });
  const { sendForJson } = requester;
  const appJwt = (): string => createAppJwt({ appId, privateKeyPem, nowSeconds: nowSeconds() });

  const fetchBotIdentity = async (limits: CallLimits): Promise<GithubBotIdentity> => {
    const { slug } = await sendForJson({
      method: 'GET',
      path: '/app',
      token: appJwt(),
      schema: AppSchema,
      ...limits,
    });
    const login = `${slug}${BOT_SUFFIX}`;
    const { id } = await sendForJson({
      method: 'GET',
      path: `/users/${encodeURIComponent(slug)}${BOT_SUFFIX}`,
      schema: UserSchema,
      ...limits,
    });

    return { name: login, email: `${id}+${login}@${NOREPLY_DOMAIN}` };
  };

  let identity: Promise<GithubBotIdentity> | null = null;

  return {
    mintInstallationToken: async ({ installationId, repo, ...limits }) => {
      const { name } = splitRepoSlug({ repo });
      const { token } = await sendForJson({
        method: 'POST',
        path: `/app/installations/${installationId}/access_tokens`,
        token: appJwt(),
        body: { repositories: [name], permissions: INSTALLATION_PERMISSIONS },
        schema: InstallationTokenSchema,
        ...limits,
      });

      return token;
    },
    fetchDefaultBranch: async ({ token, repo, ...limits }) => {
      const { owner, name } = splitRepoSlug({ repo });
      const { default_branch: defaultBranch } = await sendForJson({
        method: 'GET',
        path: `/repos/${owner}/${name}`,
        token,
        schema: RepositorySchema,
        ...limits,
      });

      return defaultBranch;
    },
    botIdentity: (limits = {}) => {
      // The promise is cached, so concurrent callers share one fetch and a cached identity needs
      // no request; a failure, a stop included, is not kept.
      identity ??= fetchBotIdentity(limits).catch((error: unknown) => {
        identity = null;
        throw error;
      });

      return identity;
    },
    fetchIssue: async ({ token, repo, number, ...limits }) => {
      const { owner, name } = splitRepoSlug({ repo });
      const { title, body, state } = await sendForJson({
        method: 'GET',
        path: `/repos/${owner}/${name}/issues/${number}`,
        token,
        schema: IssueSchema,
        ...limits,
      });

      return { title, body, state };
    },
    ...createPullRequestCalls({ requester }),
    ...createChecksCalls({ requester }),
    ...createCheckFixCalls({ requester }),
    ...createConversationCalls({ requester }),
  };
};
