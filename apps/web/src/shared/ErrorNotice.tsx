import { ApiError } from '../api/api-error.ts';
import type { ClientErrorCode } from '../api/api-error.ts';
import styles from './ErrorNotice.module.css';

const UNEXPECTED = 'Something went wrong on our side. Try again.';

// Exhaustive on purpose: a new error code fails typecheck until someone decides what to tell the user.
const ERROR_COPY = {
  invalid_request: UNEXPECTED,
  not_found: UNEXPECTED,
  internal: UNEXPECTED,
  invalid_response: UNEXPECTED,
  unreachable: 'Cannot reach the Agent Factory API. Check that it is running and try again.',
} satisfies Record<ClientErrorCode, string>;

const errorCopy = ({ error }: { error: unknown }) =>
  error instanceof ApiError ? ERROR_COPY[error.code] : UNEXPECTED;

type ErrorNoticeProps = {
  error: unknown;
  onRetry: () => void;
  isRetrying?: boolean;
};

export const ErrorNotice = ({ error, onRetry, isRetrying = false }: ErrorNoticeProps) => (
  <div role="alert" className={styles.notice}>
    <p>{errorCopy({ error })}</p>
    <button type="button" onClick={onRetry} disabled={isRetrying}>
      {isRetrying ? 'Retrying…' : 'Retry'}
    </button>
  </div>
);
