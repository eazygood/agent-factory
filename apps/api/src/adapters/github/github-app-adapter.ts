import { z } from 'zod';

import type { CallLimits } from '../../entities/run-ports.ts';
import { createAppJwt } from './github-app-jwt.ts';
import { createGithubRequester, discardBody } from './github-request.ts';
import type { GithubFetch } from './github-request.ts';

export type { GithubFetch } from './github-request.ts';

const BOT_SUFFIX = '[bot]';
const NOREPLY_DOMAIN = 'users.noreply.github.com';
const INSTALLATION_PERMISSIONS = { contents: 'write', pull_requests: 'write' };
// What GitHub accepts for an owner and a repository name; it also keeps the value path-safe.
const REPOSITORY = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const REPOSITORY_MESSAGE = 'The repository must be "owner/name"';
const MILLISECONDS_PER_SECOND = 1000;

const AppSchema = z.object({ slug: z.string().min(1) });
const UserSchema = z.object({ id: z.number().int() });
const InstallationTokenSchema = z.object({ token: z.string().min(1) });
const RepositorySchema = z.object({ default_branch: z.string().min(1) });
// https only, as the board's contract requires: one odd stored URL would fail every card.
const PullRequestSchema = z.object({
  number: z.number().int(),
  html_url: z.url({ protocol: /^https$/ }),
});

export type GithubBotIdentity = { name: string; email: string };

export type GithubApp = {
  mintInstallationToken: (
    input: { installationId: number; repo: string } & CallLimits,
  ) => Promise<string>;
  fetchDefaultBranch: (input: { token: string; repo: string } & CallLimits) => Promise<string>;
  // Fetched once and cached; the limits of the call that starts the lookup bound both its requests.
  botIdentity: (limits?: CallLimits) => Promise<GithubBotIdentity>;
  openPullRequest: (
    input: {
      token: string;
      repo: string;
      head: string;
      base: string;
      title: string;
      body: string;
    } & CallLimits,
  ) => Promise<{ number: number; url: string }>;
  requestReview: (
    input: { token: string; repo: string; number: number; reviewer: string } & CallLimits,
  ) => Promise<void>;
};

const splitRepository = ({ repo }: { repo: string }): { owner: string; name: string } => {
  const [, owner, name] = REPOSITORY.exec(repo) ?? [];

  if (owner === undefined || name === undefined) {
    throw new Error(REPOSITORY_MESSAGE);
  }

  return { owner, name };
};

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
  const { send, sendForJson } = createGithubRequester({ fetch });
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
      token: appJwt(),
      schema: UserSchema,
      ...limits,
    });

    return { name: login, email: `${id}+${login}@${NOREPLY_DOMAIN}` };
  };

  let identity: Promise<GithubBotIdentity> | null = null;

  return {
    mintInstallationToken: async ({ installationId, repo, ...limits }) => {
      const { name } = splitRepository({ repo });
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
      const { owner, name } = splitRepository({ repo });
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
    openPullRequest: async ({ token, repo, head, base, title, body, ...limits }) => {
      const { owner, name } = splitRepository({ repo });
      const pullRequest = await sendForJson({
        method: 'POST',
        path: `/repos/${owner}/${name}/pulls`,
        token,
        body: { title, head, base, body },
        schema: PullRequestSchema,
        ...limits,
      });

      return { number: pullRequest.number, url: pullRequest.html_url };
    },
    requestReview: async ({ token, repo, number, reviewer, ...limits }) => {
      const { owner, name } = splitRepository({ repo });
      const response = await send({
        method: 'POST',
        path: `/repos/${owner}/${name}/pulls/${number}/requested_reviewers`,
        token,
        body: { reviewers: [reviewer] },
        ...limits,
      });

      await discardBody({ response });
    },
  };
};
