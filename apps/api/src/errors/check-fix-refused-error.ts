import type { CheckFixRefusal } from '../entities/check-fix.ts';
import { AppError } from './app-error.ts';

const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;

const MESSAGE_BY_REFUSAL: Record<CheckFixRefusal, string> = {
  no_failed_checks: 'There are no failed checks to fix',
  run_active: 'A run is already active',
  daily_limit: 'The repo reached its daily run limit',
  repo_disconnected: 'The repo is not connected',
};

// invalid_request for the same reason as RetryRefusedError: the dashboard shows the message.
export class CheckFixRefusedError extends AppError {
  constructor({ refusal }: { refusal: CheckFixRefusal }) {
    super({
      code: 'invalid_request',
      message: MESSAGE_BY_REFUSAL[refusal],
      statusCode: refusal === 'daily_limit' ? HTTP_TOO_MANY_REQUESTS : HTTP_CONFLICT,
    });
  }
}
