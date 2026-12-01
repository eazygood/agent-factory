import { isApiError } from '../api/api-error.ts';
import styles from './ErrorNotice.module.css';

const UNEXPECTED = 'Something went wrong on our side. Try again.';
const UNREACHABLE = 'Cannot reach the Agent Factory API. Check that it is running and try again.';

type ErrorNoticeProps = {
  error: unknown;
  onRetry: () => void;
  isRetrying?: boolean;
};

export const ErrorNotice = ({ error, onRetry, isRetrying = false }: ErrorNoticeProps) => (
  <div role="alert" className={styles.notice}>
    <p>{isApiError({ error, code: 'unreachable' }) ? UNREACHABLE : UNEXPECTED}</p>
    <button type="button" onClick={onRetry} disabled={isRetrying}>
      {isRetrying ? 'Retrying…' : 'Retry'}
    </button>
  </div>
);
