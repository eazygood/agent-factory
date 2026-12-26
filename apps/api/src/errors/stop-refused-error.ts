import type { StopRefusal } from '../entities/ticket-stop.ts';
import { AppError } from './app-error.ts';

const HTTP_CONFLICT = 409;

const MESSAGE_BY_REFUSAL: Record<StopRefusal, string> = {
  no_run: 'This ticket has no run to stop',
  not_stoppable: 'This ticket has no run that can be stopped',
};

// Reuses invalid_request for the reason RetryRefusedError does.
export class StopRefusedError extends AppError {
  constructor({ refusal }: { refusal: StopRefusal }) {
    super({
      code: 'invalid_request',
      message: MESSAGE_BY_REFUSAL[refusal],
      statusCode: HTTP_CONFLICT,
    });
  }
}
