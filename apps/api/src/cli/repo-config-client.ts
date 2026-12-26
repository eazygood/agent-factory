import { ApiErrorBodySchema, CurrencySchema, RepoListSchema } from '@agent-factory/contracts';
import { z } from 'zod';

// Only what the CLI prints; the API has already validated and stored the rest.
const RepoConfigSchema = z.object({
  allowedSenders: z.array(z.string()),
  allowedHosts: z.array(z.string()),
  checks: z.array(z.object({ name: z.string(), command: z.string() })),
  runCap: z.number(),
  runCapIsDefault: z.boolean(),
  monthlyBudget: z.number(),
  monthlyBudgetIsDefault: z.boolean(),
  currency: CurrencySchema,
});

export type RepoConfig = z.infer<typeof RepoConfigSchema>;

// `checks` stays unknown on purpose: the API is the one place that validates it. A budget of null
// goes back to the default.
export type RepoConfigRequest = {
  allow?: string[];
  disallow?: string[];
  checks?: unknown;
  allowHosts?: string[];
  disallowHosts?: string[];
  runCap?: number | null;
  monthlyBudget?: number | null;
};

const errorMessageFrom = async ({ response }: { response: Response }): Promise<string> => {
  const body = ApiErrorBodySchema.safeParse(await response.json().catch(() => null));

  return body.success ? body.data.error.message : `API answered ${response.status}`;
};

const requestJson = async ({
  apiUrl,
  path,
  init,
}: {
  apiUrl: string;
  path: string;
  init?: RequestInit;
}): Promise<unknown> => {
  const response = await fetch(`${apiUrl}${path}`, init).catch((cause: unknown) => {
    throw new Error(`API not reachable at ${apiUrl}. Is the API running? Start it with pnpm dev.`, {
      cause,
    });
  });

  if (!response.ok) throw new Error(await errorMessageFrom({ response }));

  return response.json().catch(() => null);
};

const parseBody = <T>({ schema, body }: { schema: z.ZodType<T>; body: unknown }): T => {
  const parsed = schema.safeParse(body);

  if (!parsed.success) throw new Error('The API answered with a body this CLI does not understand');

  return parsed.data;
};

// A repo that was deleted and recreated leaves a disconnected row under the same name, so the
// connected one wins.
const findRepoId = async ({ apiUrl, repo }: { apiUrl: string; repo: string }): Promise<number> => {
  const { repos } = parseBody({
    schema: RepoListSchema,
    body: await requestJson({ apiUrl, path: '/repos' }),
  });
  const wanted = repo.toLowerCase();
  const matches = repos.filter(({ owner, name }) => `${owner}/${name}`.toLowerCase() === wanted);
  const match = matches.find(({ status }) => status === 'connected') ?? matches[0];

  if (!match) {
    throw new Error(
      `Repo ${repo} is not known to the factory. Install the GitHub App on it first.`,
    );
  }

  return match.id;
};

// Without a request it only reads; the same token guards both.
export const configureRepo = async ({
  apiUrl,
  apiToken,
  repo,
  request,
}: {
  apiUrl: string;
  apiToken: string;
  repo: string;
  request?: RepoConfigRequest;
}): Promise<RepoConfig> => {
  const repoId = await findRepoId({ apiUrl, repo });
  const authorization = `Bearer ${apiToken}`;
  const body = await requestJson({
    apiUrl,
    path: `/repos/${repoId}/config`,
    init: request
      ? {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', authorization },
          body: JSON.stringify(request),
        }
      : { headers: { authorization } },
  });

  return parseBody({ schema: RepoConfigSchema, body });
};
