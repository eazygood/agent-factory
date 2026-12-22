import { z } from 'zod';

import type { IssueWriteOutcome, TelegramGithubPort } from '../../entities/telegram.ts';
import { GithubRequestError } from '../../errors/github-request-error.ts';
import { createAppJwt } from './github-app-jwt.ts';
import { splitRepoSlug } from './github-repo-slug.ts';
import { createGithubRequester, discardBody } from './github-request.ts';
import type { GithubFetch } from './github-request.ts';

// Not the worker's token: the bot may write issues and nothing else.
const ISSUES_TOKEN_PERMISSIONS = { issues: 'write' };
const MILLISECONDS_PER_SECOND = 1000;
const FIRST_REFUSAL_STATUS = 400;
const LAST_REFUSAL_STATUS = 499;

const AppSchema = z.object({ slug: z.string().min(1) });
const InstallationTokenSchema = z.object({ token: z.string().min(1) });
// https only, as the board's contract requires for a link.
const CreatedIssueSchema = z.object({
  number: z.number().int(),
  html_url: z.url({ protocol: /^https$/ }),
});

// A 4xx means GitHub looked at the request and wrote nothing. Every other failure leaves it open:
// the request may have been applied before the answer was lost.
const failureOutcome = ({ error }: { error: unknown }): { outcome: 'refused' | 'unknown' } => {
  const refused =
    error instanceof GithubRequestError &&
    error.status >= FIRST_REFUSAL_STATUS &&
    error.status <= LAST_REFUSAL_STATUS;

  return { outcome: refused ? 'refused' : 'unknown' };
};

const attemptWrite = async <Created extends object>({
  write,
}: {
  write: () => Promise<Created>;
}): Promise<IssueWriteOutcome<Created>> => {
  try {
    return { ...(await write()), outcome: 'done' };
  } catch (error) {
    return failureOutcome({ error });
  }
};

export const createGithubIssuesApp = ({
  appId,
  privateKeyPem,
  fetch,
}: {
  appId: string;
  privateKeyPem: string;
  fetch: GithubFetch;
}): TelegramGithubPort => {
  const { send, sendForJson } = createGithubRequester({ fetch });
  const appJwt = (): string =>
    createAppJwt({
      appId,
      privateKeyPem,
      nowSeconds: Math.floor(Date.now() / MILLISECONDS_PER_SECOND),
    });

  return {
    appSlug: async () => {
      const { slug } = await sendForJson({
        method: 'GET',
        path: '/app',
        token: appJwt(),
        schema: AppSchema,
      });

      return slug;
    },
    mintIssuesToken: async ({ installationId, repo }) => {
      const { name } = splitRepoSlug({ repo });
      const { token } = await sendForJson({
        method: 'POST',
        path: `/app/installations/${installationId}/access_tokens`,
        token: appJwt(),
        body: { repositories: [name], permissions: ISSUES_TOKEN_PERMISSIONS },
        schema: InstallationTokenSchema,
      });

      return token;
    },
    // A repo that is not owner/name throws before any request, so no outcome has to guess.
    createIssue: async ({ token, repo, title, body }) => {
      const { owner, name } = splitRepoSlug({ repo });

      return attemptWrite({
        write: async () => {
          const issue = await sendForJson({
            method: 'POST',
            path: `/repos/${owner}/${name}/issues`,
            token,
            body: { title, body },
            schema: CreatedIssueSchema,
          });

          return { number: issue.number, url: issue.html_url };
        },
      });
    },
    addLabel: async ({ token, repo, number, label }) => {
      const { owner, name } = splitRepoSlug({ repo });

      return attemptWrite({
        write: async () => {
          const response = await send({
            method: 'POST',
            path: `/repos/${owner}/${name}/issues/${number}/labels`,
            token,
            body: { labels: [label] },
          });

          await discardBody({ response });

          return {};
        },
      });
    },
  };
};
