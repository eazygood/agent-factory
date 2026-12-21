import { GithubRequestError } from '../../errors/github-request-error.ts';
import { TelegramRequestError } from '../../errors/telegram-request-error.ts';

// The class name only: an error's message may quote GitHub's or Telegram's answer.
export const errorNameOf = ({ error }: { error: unknown }): string =>
  error instanceof Error ? error.name : typeof error;

// A Telegram failure also names the method and the HTTP status, which tell a revoked token (401)
// from a second poller (409) or an outage. A GitHub failure names the status and the path, which
// tell an unaccepted permission from a wrong App. Both errors are built from those alone, so
// neither can quote a URL with a token in it, an answer body or the owner's text.
export const errorDetailsOf = ({
  error,
}: {
  error: unknown;
}): { errorName: string; method?: string; status?: number; path?: string } => {
  const errorName = errorNameOf({ error });

  if (error instanceof GithubRequestError) {
    return { errorName, status: error.status, path: error.path };
  }

  if (!(error instanceof TelegramRequestError)) {
    return { errorName };
  }

  return { errorName, method: error.method, status: error.status };
};
