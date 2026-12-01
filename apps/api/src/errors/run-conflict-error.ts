import { AppError } from './app-error.ts';

// Reuses invalid_request: a new code would break the web's exhaustive error-copy map, and the
// /factory skill is the only client that can trigger this.
export class RunConflictError extends AppError {
  constructor({ message }: { message: string }) {
    super({ code: 'invalid_request', message, statusCode: 409 });
  }
}
