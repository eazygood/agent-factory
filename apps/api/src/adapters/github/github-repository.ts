// What GitHub accepts for an owner and a repository name; it also keeps the value path-safe.
const REPOSITORY = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const REPOSITORY_MESSAGE = 'The repository must be "owner/name"';

export const splitRepository = ({ repo }: { repo: string }): { owner: string; name: string } => {
  const [, owner, name] = REPOSITORY.exec(repo) ?? [];

  if (owner === undefined || name === undefined) {
    throw new Error(REPOSITORY_MESSAGE);
  }

  return { owner, name };
};
