import { TelegramRequestError } from '../../errors/telegram-request-error.ts';

// The class name only: an error's message may quote GitHub's or Telegram's answer.
export const errorNameOf = ({ error }: { error: unknown }): string =>
  error instanceof Error ? error.name : typeof error;

// A Telegram failure also names the method and the HTTP status, which tell a revoked token (401)
// from a second poller (409) or an outage. The adapter builds the error from those alone, so
// neither can quote the URL (it carries the token) or the owner's text.
export const errorDetailsOf = ({
  error,
}: {
  error: unknown;
}): { errorName: string; method?: string; status?: number } => {
  const errorName = errorNameOf({ error });

  if (!(error instanceof TelegramRequestError)) {
    return { errorName };
  }

  return { errorName, method: error.method, status: error.status };
};
