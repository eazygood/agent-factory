import type { RetryRefusal } from '../entities/ticket-retry.ts';
import { AppError } from './app-error.ts';

const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;

const MESSAGE_BY_REFUSAL: Record<RetryRefusal, string> = {
  not_failed: 'Only a failed ticket can be retried',
  not_retryable: "This ticket's last run cannot be retried from the dashboard",
  run_active: 'A run is already active',
  daily_limit: 'The repo reached its daily run limit',
  repo_disconnected: 'The repo is not connected',
};

// Reuses invalid_request: a new code would break the web's exhaustive error-copy map, and the
// dashboard shows the message itself. The status tells a limit (429) from a state conflict (409).
export class RetryRefusedError extends AppError {
  constructor({ refusal }: { refusal: RetryRefusal }) {
    super({
      code: 'invalid_request',
      message: MESSAGE_BY_REFUSAL[refusal],
      statusCode: refusal === 'daily_limit' ? HTTP_TOO_MANY_REQUESTS : HTTP_CONFLICT,
    });
  }
}
