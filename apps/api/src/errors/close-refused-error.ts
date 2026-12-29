import type { CloseRefusal } from '../entities/ticket-close.ts';
import { AppError } from './app-error.ts';

const HTTP_CONFLICT = 409;

const MESSAGE_BY_REFUSAL: Record<CloseRefusal, string> = {
  not_failed: 'Only a failed ticket can be closed; stop a running one first',
};

export class CloseRefusedError extends AppError {
  constructor({ refusal }: { refusal: CloseRefusal }) {
    super({
      code: 'invalid_request',
      message: MESSAGE_BY_REFUSAL[refusal],
      statusCode: HTTP_CONFLICT,
    });
  }
}
