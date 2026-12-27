import type { ConflictRunRefusal } from '../entities/conflict-run.ts';
import { AppError } from './app-error.ts';

const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;

const MESSAGE_BY_REFUSAL: Record<ConflictRunRefusal, string> = {
  no_conflict: 'There is no conflict to resolve',
  run_active: 'A run is already active',
  daily_limit: 'The repo reached its daily run limit',
  repo_disconnected: 'The repo is not connected',
};

// invalid_request for the same reason as RetryRefusedError: the dashboard shows the message.
export class ConflictRunRefusedError extends AppError {
  constructor({ refusal }: { refusal: ConflictRunRefusal }) {
    super({
      code: 'invalid_request',
      message: MESSAGE_BY_REFUSAL[refusal],
      statusCode: refusal === 'daily_limit' ? HTTP_TOO_MANY_REQUESTS : HTTP_CONFLICT,
    });
  }
}
