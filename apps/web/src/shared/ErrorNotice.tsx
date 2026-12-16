import { ApiError, isApiError } from '../api/api-error.ts';
import styles from './ErrorNotice.module.css';

const UNEXPECTED = 'Something went wrong on our side. Try again.';
const UNREACHABLE = 'Cannot reach the Agent Factory API. Check that it is running and try again.';

type ErrorNoticeProps = {
  error: unknown;
  // Left out where the screen already has its own control that repeats the action.
  onRetry?: () => void;
  isRetrying?: boolean;
};

// An invalid_request carries the server's own readable reason (a retry refused, a daily limit);
// any other message may describe internals, so it stays off the screen.
const messageOf = ({ error }: { error: unknown }) => {
  if (isApiError({ error, code: 'unreachable' })) {
    return UNREACHABLE;
  }

  return error instanceof ApiError && error.code === 'invalid_request' ? error.message : UNEXPECTED;
};

export const ErrorNotice = ({ error, onRetry, isRetrying = false }: ErrorNoticeProps) => (
  <div role="alert" className={styles.notice}>
    <p>{messageOf({ error })}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} disabled={isRetrying}>
        {isRetrying ? 'Retrying…' : 'Retry'}
      </button>
    )}
  </div>
);
