import { AppError } from './app-error.ts';

export class UnauthorizedError extends AppError {
  constructor({ message }: { message: string }) {
    super({ code: 'unauthorized', message, statusCode: 401 });
  }
}
