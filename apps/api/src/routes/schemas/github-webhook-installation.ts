import { z } from 'zod';

import type { GithubRepoRef, GithubWebhookOf } from '../../entities/github-webhook.ts';
import { GITHUB_LOGIN_PATTERN, GithubIdSchema, REPO_NAME_PATTERN } from './github-names.ts';

const FULL_NAME_SEPARATOR = '/';

const RepositoryEntrySchema = z
  .object({ id: GithubIdSchema, full_name: z.string() })
  .transform(({ id, full_name }, ctx): GithubRepoRef => {
    const [owner, name, ...rest] = full_name.split(FULL_NAME_SEPARATOR);
    if (
      rest.length > 0 ||
      !owner ||
      !name ||
      !GITHUB_LOGIN_PATTERN.test(owner) ||
      !REPO_NAME_PATTERN.test(name)
    ) {
      ctx.issues.push({
        code: 'custom',
        message: 'Invalid repository full name',
        input: full_name,
      });
      return z.NEVER;
    }
    return { githubId: id, owner, name };
  });

const InstallationSchema = z.object({
  id: GithubIdSchema,
  account: z.object({
    login: z
      .string()
      .regex(GITHUB_LOGIN_PATTERN)
      .transform((login) => login.toLowerCase()),
  }),
});

const installationAdded = ({
  installation,
  repositories,
}: {
  installation: z.infer<typeof InstallationSchema>;
  repositories: GithubRepoRef[];
}): GithubWebhookOf<'installation_added'> => ({
  kind: 'installation_added',
  installationId: installation.id,
  accountLogin: installation.account.login,
  repositories,
});

const installationRemoved = ({
  installationId,
  githubIds,
}: {
  installationId: number;
  githubIds: number[] | null;
}): GithubWebhookOf<'installation_removed'> => ({
  kind: 'installation_removed',
  installationId,
  githubIds,
});

export const InstallationCreatedSchema = z
  .object({
    installation: InstallationSchema,
    repositories: z.array(RepositoryEntrySchema).nullish(),
  })
  .transform(({ installation, repositories }) =>
    installationAdded({ installation, repositories: repositories ?? [] }),
  ) satisfies z.ZodType<GithubWebhookOf<'installation_added'>>;

export const RepositoriesAddedSchema = z
  .object({ installation: InstallationSchema, repositories_added: z.array(RepositoryEntrySchema) })
  .transform(({ installation, repositories_added }) =>
    installationAdded({ installation, repositories: repositories_added }),
  ) satisfies z.ZodType<GithubWebhookOf<'installation_added'>>;

export const InstallationDeletedSchema = z
  .object({ installation: z.object({ id: GithubIdSchema }) })
  .transform(({ installation }) =>
    installationRemoved({ installationId: installation.id, githubIds: null }),
  ) satisfies z.ZodType<GithubWebhookOf<'installation_removed'>>;

// Only the ids matter for a removal, so an odd full_name never blocks it.
export const RepositoriesRemovedSchema = z
  .object({
    installation: z.object({ id: GithubIdSchema }),
    repositories_removed: z.array(z.object({ id: GithubIdSchema })),
  })
  .transform(({ installation, repositories_removed }) =>
    installationRemoved({
      installationId: installation.id,
      githubIds: repositories_removed.map(({ id }) => id),
    }),
  ) satisfies z.ZodType<GithubWebhookOf<'installation_removed'>>;
